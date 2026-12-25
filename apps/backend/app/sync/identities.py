"""Shared identity mapping, canonical keys, and guest relinking for sync."""
import re
from datetime import datetime, timezone

from fastapi import HTTPException
from sqlalchemy import or_
from sqlalchemy.orm import Session

from ..db import next_seq
from ..models import Expense, Friendship, Group, GroupMember, Person, Settlement, User, new_id

SPLIT_METHODS = {"equal", "exact", "percentage", "shares"}
SOURCES = {"manual", "voice", "receipt", "chat", "import", "recurring"}
STATUSES = {"PENDING_CONFIRMATION", "CONFIRMED", "NOT_RECEIVED"}
DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")
DELETED_USER = "Deleted user"
# Matches MAX_PAISE in apps/android/lib/paisa/domain/money.ts (₹10,000 crore, well inside BIGINT and JS safe integers).
MAX_AMOUNT_MINOR = 10_000_000_000_000


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def refuse(detail: str, status: int = 422) -> HTTPException:
    """`detail` is shown to the person using the app, so it is written for them."""
    return HTTPException(status_code=status, detail=detail)


def user_key(user_id: str) -> str:
    return f"u:{user_id}"


def is_day(value: object) -> bool:
    if not isinstance(value, str) or not DAY.match(value):
        return False
    try:
        datetime.strptime(value, "%Y-%m-%d")
        return True
    except ValueError:
        return False


def is_amount(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and 0 <= value <= MAX_AMOUNT_MINOR


def connected_users(db: Session, user_id: str) -> set[str]:
    """Accounts this one may link to and whose UPI ID it may see: accepted friends and people sharing a group."""
    found: set[str] = set()
    for row in db.query(Friendship).filter(Friendship.status == "accepted", or_(Friendship.requester_id == user_id, Friendship.addressee_id == user_id)):
        found.add(row.addressee_id if row.requester_id == user_id else row.requester_id)
    group_ids = [m.group_id for m in db.query(GroupMember).filter(GroupMember.canon == user_key(user_id), GroupMember.active.is_(True))]
    if group_ids:
        for member in db.query(GroupMember).filter(GroupMember.group_id.in_(group_ids), GroupMember.active.is_(True), GroupMember.canon.like("u:%")):
            found.add(member.canon[2:])
    found.discard(user_id)
    return found


class Book:
    """The caller's own list of people, used to translate between their ids and canonical keys."""

    def __init__(self, db: Session, user: User):
        self.db = db
        self.user = user
        self.me = user_key(user.id)
        self.by_id: dict[str, Person] = {}
        self.by_canon: dict[str, Person] = {}
        for row in sorted(db.query(Person).filter(Person.owner_id == user.id), key=lambda p: p.id):
            self.remember(row)

    def remember(self, row: Person) -> None:
        self.by_id[row.id] = row
        known = self.by_canon.get(row.canon)
        # One record stands for each person: a live one before a deleted one, and "me" before a stray copy.
        if known is None or (known.deleted and not row.deleted) or (row.is_me and not known.is_me and not row.deleted):
            self.by_canon[row.canon] = row

    def canon_of(self, person_id: object) -> str:
        row = self.by_id.get(person_id) if isinstance(person_id, str) else None
        if row is None:
            raise refuse("One of the people in this record is not on the server yet. Sync again in a moment.")
        return row.canon

    def id_of(self, canon: str) -> str:
        """The caller's record for this person, added to their list when they have none yet."""
        row = self.by_canon.get(canon)
        if row is None:
            row = self._add(canon)
        return row.id

    def _add(self, canon: str) -> Person:
        name, upi = "Guest", None
        if canon == self.me:
            name = self.user.display_name
        elif canon.startswith("u:"):
            other = self.db.get(User, canon[2:])
            name = other.display_name if other else DELETED_USER
        else:
            source = self.db.get(Person, canon[2:])
            if source is not None:
                name, upi = source.display_name, source.upi_vpa
        row = Person(id=new_id(), owner_id=self.user.id, display_name=name, is_me=canon == self.me, canon=canon, upi_vpa=upi, updated_at=now_iso(), deleted=False, seq=next_seq(self.db))
        self.db.add(row)
        self.remember(row)
        return row


def group_access(db: Session, user: User, group: Group) -> bool:
    member = db.get(GroupMember, (group.id, user_key(user.id)))
    return group.owner_id == user.id or (member is not None and member.active)


def touch_group_records(db: Session, group_id: str, seq: int) -> None:
    """Hands the group's records out again, for example to someone who has just joined."""
    db.query(Expense).filter(Expense.group_id == group_id).update({Expense.seq: seq})
    db.query(Settlement).filter(Settlement.group_id == group_id).update({Settlement.seq: seq})


def relink(db: Session, old: str, new: str) -> None:
    """A guest turned out to be someone with an account: every record naming the guest now names the account."""
    if old == new:
        return
    seq = next_seq(db)
    group_ids: set[str] = set()
    for member in db.query(GroupMember).filter(GroupMember.canon == old).all():
        group_ids.add(member.group_id)
        already = db.get(GroupMember, (member.group_id, new))
        if already is not None:
            already.active = already.active or member.active
        else:
            db.add(GroupMember(group_id=member.group_id, canon=new, active=member.active))
        db.delete(member)
    db.flush()
    for group in db.query(Group).filter(Group.id.in_(group_ids)) if group_ids else []:
        group.seq = seq
    source = db.get(Person, old[2:]) if old.startswith("g:") else None
    conditions = [Expense.payer == old]
    if group_ids:
        conditions.append(Expense.group_id.in_(group_ids))
    if source is not None:
        conditions.append((Expense.owner_id == source.owner_id) & Expense.group_id.is_(None))
    swap = lambda key: new if key == old else key  # noqa: E731
    for expense in db.query(Expense).filter(or_(*conditions)):
        shares = [{**share, "member": swap(share["member"])} for share in expense.shares]
        items = None if expense.items is None else [{**item, "members": list(dict.fromkeys(swap(m) for m in item["members"]))} for item in expense.items]
        if expense.payer == old or shares != expense.shares or items != expense.items:
            expense.payer, expense.shares, expense.items = swap(expense.payer), shares, items
        expense.seq = seq
    for payment in db.query(Settlement).filter(or_(Settlement.from_canon == old, Settlement.to_canon == old)):
        payment.from_canon, payment.to_canon, payment.seq = swap(payment.from_canon), swap(payment.to_canon), seq
    for group_id in group_ids:
        touch_group_records(db, group_id, seq)
    new_user = new[2:] if new.startswith("u:") else None
    for person in db.query(Person).filter(Person.canon == old):
        if person.owner_id == new_user:
            # Their own copy of "the guest who was me" is no longer needed: records now point at their own entry.
            person.deleted = True
        else:
            person.canon = new
        person.seq = seq
