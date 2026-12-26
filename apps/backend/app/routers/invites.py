import logging
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import DbSession, next_seq
from ..idempotency import Once
from ..models import Group, GroupMember, Invite, Person, User
from ..observability import log_event
from ..security import current_user, optional_user, rate_hit, require_terms
from ..shapes import friend_out
from ..sync import group_access, relink, touch_group_records, user_key
from .friends import between, make_friends

router = APIRouter(prefix="/api/v1/invites", tags=["invites"])
log = logging.getLogger("paisa.invites")


class InviteIn(BaseModel):
    kind: str
    group_id: str | None = None


class ClaimIn(BaseModel):
    guest_id: str | None = None


def _iso(moment: datetime) -> str:
    moment = moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)
    return moment.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _live(db: Session, token: str) -> Invite:
    invite = db.get(Invite, token)
    if invite is None:
        raise HTTPException(404, "This invite has expired. Ask for a new one.")
    expires = invite.expires_at if invite.expires_at.tzinfo else invite.expires_at.replace(tzinfo=timezone.utc)
    if expires <= datetime.now(timezone.utc):
        raise HTTPException(404, "This invite has expired. Ask for a new one.")
    return invite


def _guest_slots(db: Session, group_id: str) -> list[dict]:
    """People in the group added by name only. Whoever opens the invite may be one of them."""
    slots = []
    for member in db.query(GroupMember).filter(GroupMember.group_id == group_id, GroupMember.active.is_(True), GroupMember.canon.like("g:%")):
        person = db.get(Person, member.canon[2:])
        if person is not None and not person.deleted:
            slots.append({"id": person.id, "name": person.display_name})
    return sorted(slots, key=lambda slot: slot["name"].lower())


@router.post("")
def create(body: InviteIn, db: DbSession, once: Once = Depends(), user: User = Depends(current_user)):
    earlier = once.earlier(db, user.id, "invite", body.model_dump())
    if earlier is not None:
        return earlier
    require_terms(user)
    rate_hit(db, user.id, "invite", get_settings().invites_per_hour, 3600)
    if body.kind not in ("friend", "group"):
        raise HTTPException(422, "That kind of invite is not known.")
    group_id = None
    if body.kind == "group":
        group = db.get(Group, body.group_id) if body.group_id else None
        if group is None or group.deleted or not group_access(db, user, group):
            raise HTTPException(422, "That group is not on the server yet. Sync, then try again.")
        group_id = group.id
    invite = Invite(token=secrets.token_urlsafe(18), kind=body.kind, inviter_id=user.id, group_id=group_id, expires_at=datetime.now(timezone.utc) + timedelta(days=get_settings().invite_days))
    db.add(invite)
    log_event(log, logging.INFO, "invite.created", kind=invite.kind, group_id=group_id)
    return once.remember(db, user.id, "invite", {"token": invite.token, "kind": invite.kind, "group_id": invite.group_id, "expires_at": _iso(invite.expires_at)}, body.model_dump())


@router.get("/{token}")
def preview(token: str, db: DbSession, viewer: User | None = Depends(optional_user)):
    """Open to anyone holding the link (the website shows it), so it says only what the link is for."""
    invite = _live(db, token)
    inviter = db.get(User, invite.inviter_id)
    group = db.get(Group, invite.group_id) if invite.group_id else None
    if inviter is None or (invite.kind == "group" and (group is None or group.deleted)):
        raise HTTPException(404, "This invite has expired. Ask for a new one.")
    return {
        "token": invite.token, "kind": invite.kind, "inviter_name": inviter.display_name,
        "group_id": group.id if group else None, "group_name": group.name if group else None,
        "member_count": db.query(GroupMember).filter(GroupMember.group_id == group.id, GroupMember.active.is_(True)).count() if group else None,
        "guest_slots": _guest_slots(db, group.id) if group else [],
        "expires_at": _iso(invite.expires_at), "mine": viewer is not None and viewer.id == invite.inviter_id,
    }


@router.post("/{token}/claim")
def claim(token: str, body: ClaimIn, db: DbSession, once: Once = Depends(), user: User = Depends(current_user)):
    earlier = once.earlier(db, user.id, f"claim:{token}", body.model_dump())
    if earlier is not None:
        return earlier
    invite = _live(db, token)
    inviter = db.get(User, invite.inviter_id)
    if inviter is None:
        raise HTTPException(404, "This invite has expired. Ask for a new one.")
    if inviter.id == user.id:
        raise HTTPException(409, "This is your own invite. Send it to the person you want to add.")
    require_terms(user)
    joined = between(db, inviter.id, user.id)
    if joined is not None and joined.status == "blocked":
        raise HTTPException(409, "You cannot join this invite.")
    make_friends(db, inviter.id, user.id)
    claimed = None
    if invite.kind == "group":
        group = db.get(Group, invite.group_id)
        if group is None or group.deleted:
            raise HTTPException(404, "This invite has expired. Ask for a new one.")
        me = user_key(user.id)
        if body.guest_id:
            slot = db.get(GroupMember, (group.id, f"g:{body.guest_id}"))
            if slot is None or not slot.active:
                raise HTTPException(409, "That place has already been taken. Open the invite again.")
            db.flush()
            # Everything recorded against the guest becomes this person's, in every group the guest was in.
            relink(db, f"g:{body.guest_id}", me)
            claimed = body.guest_id
        else:
            member = db.get(GroupMember, (group.id, me))
            if member is None:
                db.add(GroupMember(group_id=group.id, canon=me, active=True))
            else:
                member.active = True
            seq = next_seq(db)
            group.seq = seq
            touch_group_records(db, group.id, seq)
    log_event(log, logging.INFO, "invite.claimed", kind=invite.kind, group_id=invite.group_id, claimed_guest=claimed is not None)
    return once.remember(db, user.id, f"claim:{token}", {"friend": friend_out(inviter), "group_id": invite.group_id, "claimed_guest_id": claimed}, body.model_dump())
