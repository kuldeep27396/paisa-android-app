import csv
import io
import logging
import re
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response
from pydantic import BaseModel, Field
from sqlalchemy import and_, or_
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import DbSession, next_seq
from ..models import CardBillReview, DeletionRequest, Expense, Friendship, Group, GroupMember, IdempotentAnswer, Invite, Person, RefreshToken, Report, Settlement, User
from ..observability import log_event
from ..security import current_user, rate_hit, read_token
from ..shapes import lookup_out, user_out
from ..sync import DELETED_USER, Book, user_key, visible_groups
from .backups import queue_owner_backup_deletion

router = APIRouter(prefix="/api/v1", tags=["users"])
log = logging.getLogger("paisa.users")

USERNAME = re.compile(r"^[a-z0-9_]{3,30}$")
UPI = re.compile(r"^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9]{1,63}$")


class ProfilePatch(BaseModel):
    display_name: str | None = None
    username: str | None = None
    upi_vpa: str | None = None


@router.get("/users/me")
def me(user: User = Depends(current_user)):
    return user_out(user)


@router.patch("/users/me")
def update_me(patch: ProfilePatch, db: DbSession, user: User = Depends(current_user)):
    sent = patch.model_fields_set
    if "display_name" in sent and patch.display_name is not None:
        if not patch.display_name.strip():
            raise HTTPException(422, "Enter a name.")
        user.display_name = patch.display_name.strip()[:120]
    if "username" in sent:
        username = patch.username.strip().lstrip("@").lower() if patch.username else None
        if username is not None and not USERNAME.match(username):
            raise HTTPException(422, "A username is 3 to 30 letters, numbers or underscores.")
        if username is not None and db.query(User).filter(User.username == username, User.id != user.id).first() is not None:
            raise HTTPException(409, "That username is taken. Try another.")
        user.username = username
    if "upi_vpa" in sent:
        upi = patch.upi_vpa.strip() if patch.upi_vpa else None
        if upi is not None and not UPI.match(upi):
            raise HTTPException(422, "That does not look like a UPI ID. It should look like name@bank.")
        user.upi_vpa = upi
    # Friends' phones pick up the new name or UPI ID on their next sync.
    seq = next_seq(db)
    db.query(Person).filter(Person.canon == user_key(user.id)).update({Person.seq: seq})
    return user_out(user)


@router.get("/users/lookup")
def lookup(db: DbSession, q: str = Query(min_length=1, max_length=320), user: User = Depends(current_user)):
    """Exact match on a whole @username or email. Never a partial match, a list or a suggestion."""
    rate_hit(db, user.id, "lookup", get_settings().lookups_per_hour, 3600)
    text = q.strip().lower()
    if text.startswith("@"):
        found = db.query(User).filter(User.username == text[1:]).first()
    elif "@" in text:
        found = db.query(User).filter(User.email == text).first()
    else:
        found = db.query(User).filter(User.username == text).first()
    if found is None or found.id == user.id:
        raise HTTPException(404, "Nobody was found with exactly that.")
    # Either direction: a block hides the blocked person from the blocker and the blocker from them.
    blocked = db.query(Friendship).filter(
        Friendship.status == "blocked",
        or_(
            and_(Friendship.requester_id == user.id, Friendship.addressee_id == found.id),
            and_(Friendship.requester_id == found.id, Friendship.addressee_id == user.id),
        ),
    ).first()
    if blocked is not None:
        raise HTTPException(404, "Nobody was found with exactly that.")
    return lookup_out(found)


@router.post("/users/me/accept-terms")
def accept_terms(user: User = Depends(current_user)):
    """Records that this person has accepted the terms. Safe to send again; the first acceptance stands."""
    first = user.terms_accepted_at is None
    if first:
        user.terms_accepted_at = datetime.now(timezone.utc)
    log_event(log, logging.INFO, "account.terms_accepted", first_time=first)
    return user_out(user)


REPORT_KINDS = {"user", "expense", "settlement", "group"}


class ReportIn(BaseModel):
    target_user_id: str | None = Field(default=None, max_length=36)
    kind: str = Field(max_length=16)
    reference_id: str | None = Field(default=None, max_length=64)
    details: str | None = Field(default=None, max_length=2000)


@router.post("/users/me/reports", status_code=201)
def make_report(body: ReportIn, db: DbSession, user: User = Depends(current_user)):
    """A report about a person or a shared entry, for the owner to review. No copy of the entry is attached."""
    if body.kind not in REPORT_KINDS:
        raise HTTPException(422, "That kind of report is not known.")
    if body.target_user_id is not None and db.get(User, body.target_user_id) is None:
        raise HTTPException(404, "That person could not be found.")
    rate_hit(db, user.id, "report", get_settings().reports_per_day, 86400)
    report = Report(
        reporter_id=user.id,
        target_user_id=body.target_user_id,
        kind=body.kind,
        reference_id=body.reference_id,
        details=(body.details or "").strip()[:2000] or None,
    )
    db.add(report)
    db.flush()
    return {"received": True, "id": report.id}


@router.get("/users/me/export")
def export(db: DbSession, user: User = Depends(current_user)):
    book = Book(db, user)
    seen, _gone = visible_groups(db, user)
    names = {g.id: g.name for g in db.query(Group).filter(Group.id.in_(seen))} if seen else {}

    def name(canon: str) -> str:
        return "Me" if canon == book.me else book.by_id[book.id_of(canon)].display_name

    out = io.StringIO()
    sheet = csv.writer(out)
    sheet.writerow(["type", "date", "title", "group", "category", "amount_minor", "currency", "paid_by", "paid_to", "my_share_minor", "status", "source", "note"])
    expenses = db.query(Expense).filter(Expense.deleted.is_(False), or_(Expense.group_id.in_(seen), (Expense.owner_id == user.id) & Expense.group_id.is_(None))).order_by(Expense.date)
    for e in expenses:
        mine = sum(s["owed_minor"] for s in e.shares if s["member"] == book.me)
        sheet.writerow(["expense", e.date, e.title, names.get(e.group_id, "Personal"), e.category or "", e.amount_minor, e.currency, name(e.payer), "", mine, "", e.source, e.note or ""])
    payments = db.query(Settlement).filter(Settlement.deleted.is_(False), or_(Settlement.group_id.in_(seen), Settlement.owner_id == user.id)).order_by(Settlement.date)
    for s in payments:
        sheet.writerow(["payment", s.date, "", names.get(s.group_id, ""), "", s.amount_minor, s.currency, name(s.from_canon), name(s.to_canon), "", s.status, "", s.note or ""])
    return Response(out.getvalue(), media_type="text/csv", headers={"Content-Disposition": 'attachment; filename="paisa-export.csv"'})


@router.delete("/users/me/ai-history", status_code=204)
def clear_ai_history(user: User = Depends(current_user)):
    # Nothing is kept from reading a photo: it is held in memory for one request and dropped.
    return Response(status_code=204)


def delete_account(db: Session, user: User) -> None:
    """Removes an account and what is theirs alone. Shared records stay whole for the people still in them.
    Used by the signed-in delete and by the owner fulfilling a website request, so both behave identically."""
    me_key = user_key(user.id)
    db.query(Expense).filter(Expense.owner_id == user.id, Expense.group_id.is_(None)).delete()
    group_ids = {g.id for g in db.query(Group.id).filter(Group.owner_id == user.id)} | {m.group_id for m in db.query(GroupMember).filter(GroupMember.canon == me_key)}
    seq = next_seq(db)
    for group_id in group_ids:
        others = db.query(GroupMember).filter(GroupMember.group_id == group_id, GroupMember.active.is_(True), GroupMember.canon.like("u:%"), GroupMember.canon != me_key).count()
        if others == 0:
            # Nobody else with an account is in it: the group and everything in it was theirs alone.
            db.query(Expense).filter(Expense.group_id == group_id).delete()
            db.query(Settlement).filter(Settlement.group_id == group_id).delete()
            db.query(GroupMember).filter(GroupMember.group_id == group_id).delete()
            db.query(Group).filter(Group.id == group_id).delete()
        else:
            # Shared with others: their records stay whole, and this person shows in them as "Deleted user".
            db.query(Group).filter(Group.id == group_id).update({Group.seq: seq})
    kept = {g.id for g in db.query(Group.id)}
    for payment in db.query(Settlement).filter(Settlement.owner_id == user.id):
        if payment.group_id not in kept:
            db.delete(payment)
    db.query(Person).filter(Person.owner_id == user.id).delete()
    db.query(Person).filter(Person.canon == me_key).update({Person.display_name: DELETED_USER, Person.upi_vpa: None, Person.seq: seq})
    db.query(Friendship).filter(or_(Friendship.requester_id == user.id, Friendship.addressee_id == user.id)).delete()
    db.query(Invite).filter(Invite.inviter_id == user.id).delete()
    db.query(RefreshToken).filter(RefreshToken.user_id == user.id).delete()
    db.query(IdempotentAnswer).filter(IdempotentAnswer.user_id == user.id).delete()
    queue_owner_backup_deletion(db, user.id, "account_deleted")
    db.query(CardBillReview).filter(CardBillReview.owner_id == user.id).delete()
    db.delete(user)


@router.delete("/users/me", status_code=204)
def delete_me(db: DbSession, x_reauth_token: str | None = Header(default=None), user: User = Depends(current_user)):
    if not x_reauth_token or read_token(x_reauth_token, "reauth") != user.id:
        log_event(log, logging.WARNING, "account.delete_denied", reason="missing_or_invalid_reauth")
        raise HTTPException(400, "Confirm it is you first, then try again.")
    delete_account(db, user)
    log_event(log, logging.INFO, "account.deleted", via="self")
    return Response(status_code=204)


class DeletionIn(BaseModel):
    email: str = Field(min_length=3, max_length=320)
    username: str | None = Field(default=None, max_length=60)
    reason: str | None = Field(default=None, max_length=2000)


@router.post("/account-deletion-requests", status_code=202)
def request_deletion(body: DeletionIn, db: DbSession):
    """From the website, without sign-in. It is only recorded: the owner confirms who is asking before anything is deleted."""
    if "@" not in body.email:
        raise HTTPException(422, "Enter the email address of the account.")
    email = body.email.strip().lower()
    hour_ago = datetime.now(timezone.utc) - timedelta(hours=1)
    settings = get_settings()
    recent = db.query(DeletionRequest).filter(DeletionRequest.email == email, DeletionRequest.created_at > hour_ago).count()
    if recent >= settings.deletion_requests_per_hour:
        log_event(log, logging.WARNING, "account.deletion_requested", outcome="address_capped")
        raise HTTPException(429, "Too many requests for this address. Wait a while, or sign in and delete the account in the app.")
    global_recent = db.query(DeletionRequest).filter(DeletionRequest.created_at > hour_ago).count()
    if global_recent >= settings.deletion_requests_global_per_hour:
        log_event(log, logging.WARNING, "account.deletion_requested", outcome="global_capped")
        raise HTTPException(429, "Too many deletion requests right now. Please try again later.")
    db.add(DeletionRequest(email=email, username=(body.username or "").strip()[:60] or None, reason=(body.reason or "").strip()[:2000] or None))
    log_event(log, logging.INFO, "account.deletion_requested", outcome="recorded")
    return {"received": True}
