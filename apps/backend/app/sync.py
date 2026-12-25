"""
The sync rules: taking a phone's records in (push) and handing back what changed (pull).

Each phone names people by its own ids. Records shared between accounts therefore store a canonical key per
person (see `models.py`), and this module translates in both directions so every id a caller receives is one
from their own list of people.
"""
import re
from datetime import datetime, timezone

from fastapi import HTTPException
from sqlalchemy import or_
from sqlalchemy.orm import Session

from .config import get_settings
from .db import current_seq, next_seq
from .models import Expense, Friendship, Group, GroupMember, Person, Settlement, User, new_id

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


def parse_utc(value: str) -> datetime | None:
    raw = value.strip()
    if not raw:
        return None
    iso = raw[:-1] + "+00:00" if raw.endswith("Z") else raw
    try:
        dt = datetime.fromisoformat(iso)
    except ValueError:
        return None
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def normalize_updated_at(value: object) -> str:
    if value is None or value == "":
        return now_iso()
    if not isinstance(value, str):
        raise refuse("The update timestamp was not valid.")
    dt = parse_utc(value)
    if dt is None:
        raise refuse("The update timestamp was not valid.")
    return dt.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def is_stale(row, body: dict) -> bool:
    """True when the server already holds a newer version than the one being sent; compares in UTC."""
    sent = body.get("updated_at")
    if row is None or not isinstance(sent, str) or not row.updated_at:
        return False
    sent_dt = parse_utc(sent)
    row_dt = parse_utc(row.updated_at)
    if sent_dt is not None and row_dt is not None:
        return sent_dt < row_dt
    return sent < row.updated_at


def check_expected_revision(row, body: dict) -> None:
    """Optimistic concurrency guard: when a client sends expected_revision, stale writes fail with 409."""
    if row is None or "expected_revision" not in body or body["expected_revision"] is None:
        return
    expected = body["expected_revision"]
    if not isinstance(expected, int) or isinstance(expected, bool) or expected < 1:
        raise refuse("The expected revision was not valid.")
    if expected != row.revision:
        raise refuse("This record changed on another device. Pull the latest version and try again.", 409)


def keep_server_copy(db: Session, row) -> dict:
    # Stamped again so the phone that sent the older version receives the kept one on its next pull.
    # Feed `seq` advances without inventing a new business `revision`.
    row.seq = next_seq(db)
    return {"ok": True, "kept": "server", "revision": row.revision}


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


# ───────── push ─────────

def push_person(db: Session, user: User, person_id: str, body: dict) -> dict:
    row = db.get(Person, person_id)
    if row is not None and row.owner_id != user.id:
        raise refuse("That record belongs to another account.", 409)
    check_expected_revision(row, body)
    if is_stale(row, body):
        return keep_server_copy(db, row)
    me = user_key(user.id)
    linked = body.get("linked_user_id")
    own_guest = f"g:{person_id}"
    if body.get("is_me") is True:
        canon = me
    elif row is not None and row.canon != own_guest:
        # A link the server already made (or someone else's guest) is never undone by a phone that has not heard of it yet.
        canon = row.canon
    elif isinstance(linked, str) and linked != user.id and linked in connected_users(db, user.id) and db.get(User, linked) is not None:
        canon = user_key(linked)
    else:
        # Not a friend and not in a shared group: the link is dropped, so nobody can attach a stranger to their records.
        canon = own_guest
    name = body.get("display_name")
    name = name.strip()[:120] if isinstance(name, str) and name.strip() else (row.display_name if row else "Someone")
    upi = body.get("upi_vpa") if isinstance(body.get("upi_vpa"), str) and body.get("upi_vpa") else None
    deleted = body.get("deleted") is True
    updated_at = normalize_updated_at(body.get("updated_at"))
    if row is None:
        if deleted:
            return {"ok": True}
        row = Person(id=person_id, owner_id=user.id, display_name=name, is_me=canon == me, canon=canon, upi_vpa=upi, updated_at=updated_at, deleted=False, revision=1, seq=next_seq(db))
        db.add(row)
        return {"ok": True, "revision": row.revision}
    unchanged = (
        row.display_name == name and row.upi_vpa == upi and row.is_me == (canon == me)
        and row.canon == canon and row.deleted == deleted
    )
    if unchanged:
        return {"ok": True, "revision": row.revision, "unchanged": True}
    seq = next_seq(db)
    if row.canon == own_guest and canon != own_guest:
        db.flush()
        relink(db, own_guest, canon)
    renamed = row.display_name != name or row.upi_vpa != upi
    row.display_name, row.upi_vpa, row.is_me, row.canon, row.deleted = name, upi, canon == me, canon, deleted
    row.updated_at, row.seq, row.revision = updated_at, seq, row.revision + 1
    if renamed and canon == own_guest:
        # Other members' copies of this guest follow the name its owner gives it.
        for copy in db.query(Person).filter(Person.canon == own_guest, Person.owner_id != user.id):
            copy.display_name, copy.upi_vpa, copy.seq = name, upi, seq
    return {"ok": True, "revision": row.revision}


def push_group(db: Session, user: User, group_id: str, body: dict) -> dict:
    row = db.get(Group, group_id)
    if row is not None and not group_access(db, user, row):
        raise refuse("That group could not be found.", 404)
    check_expected_revision(row, body)
    if is_stale(row, body):
        return keep_server_copy(db, row)
    deleted = body.get("deleted") is True
    if row is None and deleted:
        return {"ok": True}
    for field in ("trip_start_date", "trip_end_date"):
        if body.get(field) is not None and not is_day(body.get(field)):
            raise refuse("A trip date was not a valid day.")
    book = Book(db, user)
    member_ids = body.get("member_ids")
    if not isinstance(member_ids, list):
        raise refuse("The group's members were missing.")
    canons = list(dict.fromkeys(book.canon_of(pid) for pid in member_ids))
    name = body.get("name")
    name = name.strip()[:120] if isinstance(name, str) and name.strip() else (row.name if row else "Group")
    emoji = body.get("emoji") if isinstance(body.get("emoji"), str) else None
    simplify_debts = body.get("simplify_debts") is not False
    archived = body.get("archived") is True
    trip_start = body.get("trip_start_date")
    trip_end = body.get("trip_end_date")
    updated_at = normalize_updated_at(body.get("updated_at"))
    members = {m.canon: m for m in db.query(GroupMember).filter(GroupMember.group_id == group_id)} if row is not None else {}
    before = {canon for canon, m in members.items() if m.active}
    if row is not None:
        unchanged = (
            row.name == name and row.emoji == emoji and row.simplify_debts == simplify_debts
            and row.archived == archived and row.trip_start_date == trip_start
            and row.trip_end_date == trip_end and row.deleted == deleted and before == set(canons)
        )
        if unchanged:
            return {"ok": True, "revision": row.revision, "unchanged": True}
    seq = next_seq(db)
    values = dict(
        name=name, emoji=emoji, simplify_debts=simplify_debts, archived=archived,
        trip_start_date=trip_start, trip_end_date=trip_end,
        updated_at=updated_at, deleted=deleted, seq=seq,
    )
    if row is None:
        row = Group(id=group_id, owner_id=user.id, revision=1, **values)
        db.add(row)
        db.flush()
    else:
        for field, value in values.items():
            setattr(row, field, value)
        row.revision += 1
    for canon in canons:
        if canon in members:
            members[canon].active = True
        else:
            db.add(GroupMember(group_id=group_id, canon=canon, active=True))
    for canon, member in members.items():
        if canon not in canons:
            member.active = False
    if before != set(canons):
        touch_group_records(db, group_id, seq)
    return {"ok": True, "revision": row.revision}


def _reachable_group(db: Session, user: User, group_id: object) -> Group:
    group = db.get(Group, group_id) if isinstance(group_id, str) else None
    if group is None or not group_access(db, user, group):
        raise refuse("That group is not on the server yet. Sync again in a moment.")
    return group


def expense_access(db: Session, user: User, row: Expense) -> bool:
    if row.group_id is None:
        return row.owner_id == user.id
    group = db.get(Group, row.group_id)
    return group is not None and group_access(db, user, group)


def push_expense(db: Session, user: User, expense_id: str, body: dict) -> dict:
    row = db.get(Expense, expense_id)
    if row is not None and not expense_access(db, user, row):
        raise refuse("That expense could not be found.", 404)
    check_expected_revision(row, body)
    if is_stale(row, body):
        return keep_server_copy(db, row)
    updated_at = normalize_updated_at(body.get("updated_at"))
    if body.get("deleted") is True:
        if row is not None:
            if row.deleted:
                return {"ok": True, "revision": row.revision, "unchanged": True}
            row.deleted, row.seq, row.updated_at, row.revision = True, next_seq(db), updated_at, row.revision + 1
            return {"ok": True, "revision": row.revision}
        return {"ok": True}
    group_id = body.get("group_id")
    if group_id is not None:
        _reachable_group(db, user, group_id)
    amount = body.get("amount_minor")
    if not is_amount(amount) or amount <= 0:
        raise refuse("The amount must be a whole number of paise above zero and within the limit.")
    if not is_day(body.get("date")):
        raise refuse("The date was not a valid day.")
    method = "percentage" if body.get("split_method") == "percent" else body.get("split_method")
    if method not in SPLIT_METHODS:
        raise refuse("That way of splitting is not known.")
    book = Book(db, user)
    raw_shares = body.get("shares")
    if not isinstance(raw_shares, list) or not raw_shares:
        raise refuse("The expense has nobody to split between.")
    shares = []
    for share in raw_shares:
        owed = share.get("owed_minor") if isinstance(share, dict) else None
        if not is_amount(owed) or owed < 0:
            raise refuse("Each share must be a whole number of paise.")
        value = share.get("split_value")
        shares.append({"member": book.canon_of(share.get("member_id")), "owed_minor": owed, "split_value": value if isinstance(value, (int, float)) and not isinstance(value, bool) else None})
    if sum(share["owed_minor"] for share in shares) != amount:
        raise refuse("The shares do not add up to the amount.")
    items = None
    if isinstance(body.get("items"), list) and body["items"]:
        items = []
        for item in body["items"]:
            if not isinstance(item, dict) or not isinstance(item.get("name"), str) or not is_amount(item.get("amount_minor")) or item["amount_minor"] <= 0 or not isinstance(item.get("member_ids"), list):
                raise refuse("One of the bill's lines was not understood.")
            items.append({"name": item["name"][:200], "amount_minor": item["amount_minor"], "members": [book.canon_of(pid) for pid in item["member_ids"]]})
    title = body.get("title")
    clean_title = title.strip()[:300] if isinstance(title, str) and title.strip() else "Expense"
    currency = body.get("currency") if isinstance(body.get("currency"), str) and len(body["currency"]) == 3 else "INR"
    payer = book.canon_of(body.get("payer_id"))
    note = body.get("note") if isinstance(body.get("note"), str) else None
    source = body.get("source") if body.get("source") in SOURCES else "manual"
    category = body.get("category")[:80] if isinstance(body.get("category"), str) and body.get("category") else None
    if row is not None:
        unchanged = (
            row.group_id == group_id and row.title == clean_title and row.amount_minor == amount
            and row.currency == currency and row.payer == payer and row.split_method == method
            and row.shares == shares and row.date == body["date"] and row.note == note
            and row.source == source and row.category == category and row.items == items and row.deleted is False
        )
        if unchanged:
            return {"ok": True, "revision": row.revision, "unchanged": True}
    values = dict(
        group_id=group_id, title=clean_title, amount_minor=amount, currency=currency,
        payer=payer, split_method=method, shares=shares, date=body["date"],
        note=note, source=source, category=category, items=items,
        updated_at=updated_at, deleted=False, seq=next_seq(db),
    )
    if row is None:
        row = Expense(id=expense_id, owner_id=user.id, revision=1, **values)
        db.add(row)
    else:
        for field, value in values.items():
            setattr(row, field, value)
        row.revision += 1
    return {"ok": True, "revision": row.revision}


def settlement_access(db: Session, user: User, row: Settlement) -> bool:
    group = db.get(Group, row.group_id)
    return row.owner_id == user.id if group is None else group_access(db, user, group)


def push_settlement(db: Session, user: User, settlement_id: str, body: dict) -> dict:
    row = db.get(Settlement, settlement_id)
    if row is not None and not settlement_access(db, user, row):
        raise refuse("That payment could not be found.", 404)
    check_expected_revision(row, body)
    if is_stale(row, body):
        return keep_server_copy(db, row)
    updated_at = normalize_updated_at(body.get("updated_at"))
    if body.get("deleted") is True:
        if row is not None:
            if row.deleted:
                return {"ok": True, "revision": row.revision, "unchanged": True}
            row.deleted, row.seq, row.updated_at, row.revision = True, next_seq(db), updated_at, row.revision + 1
            return {"ok": True, "revision": row.revision}
        return {"ok": True}
    group_id = body.get("group_id")
    if not isinstance(group_id, str) or not group_id:
        raise refuse("The payment has no group.")
    group = db.get(Group, group_id)
    if group is not None and not group_access(db, user, group):
        raise refuse("That group could not be found.", 404)
    amount = body.get("amount_minor")
    if not is_amount(amount) or amount <= 0:
        raise refuse("The amount must be a whole number of paise above zero and within the limit.")
    if not is_day(body.get("date")):
        raise refuse("The date was not a valid day.")
    status = body.get("status")
    if status not in STATUSES:
        raise refuse("That payment status is not known.")
    me = user_key(user.id)
    if row is not None and row.status == "PENDING_CONFIRMATION" and status == "CONFIRMED" and row.to_canon.startswith("u:") and row.to_canon != me:
        # Only the person who was to receive the money can say it arrived. Nothing is settled on the payer's word alone.
        return keep_server_copy(db, row)
    book = Book(db, user)
    from_canon = book.canon_of(body.get("from_id"))
    to_canon = book.canon_of(body.get("to_id"))
    if from_canon == to_canon:
        raise refuse("A payment needs two different people.")
    currency = body.get("currency") if isinstance(body.get("currency"), str) and len(body["currency"]) == 3 else "INR"
    utr = body.get("utr")[:32] if isinstance(body.get("utr"), str) and body.get("utr") else None
    note = body.get("note") if isinstance(body.get("note"), str) else None
    if row is not None:
        unchanged = (
            row.group_id == group_id and row.from_canon == from_canon and row.to_canon == to_canon
            and row.amount_minor == amount and row.currency == currency and row.status == status
            and row.utr == utr and row.date == body["date"] and row.note == note and row.deleted is False
        )
        if unchanged:
            return {"ok": True, "revision": row.revision, "unchanged": True}
    values = dict(
        group_id=group_id, from_canon=from_canon, to_canon=to_canon, amount_minor=amount,
        currency=currency, status=status, utr=utr, date=body["date"],
        note=note, updated_at=updated_at, deleted=False, seq=next_seq(db),
    )
    if row is None:
        row = Settlement(id=settlement_id, owner_id=user.id, revision=1, **values)
        db.add(row)
    else:
        for field, value in values.items():
            setattr(row, field, value)
        row.revision += 1
    return {"ok": True, "revision": row.revision}


PUSH = {"people": push_person, "groups": push_group, "expenses": push_expense, "settlements": push_settlement}


# ───────── pull ─────────

def visible_groups(db: Session, user: User) -> tuple[set[str], set[str]]:
    """(groups the caller is in or made, groups they were taken out of)."""
    seen: set[str] = {g.id for g in db.query(Group.id).filter(Group.owner_id == user.id)}
    gone: set[str] = set()
    for member in db.query(GroupMember).filter(GroupMember.canon == user_key(user.id)):
        if member.active:
            seen.add(member.group_id)
        elif member.group_id not in seen:
            gone.add(member.group_id)
    return seen, gone


def pull(db: Session, user: User, since: str | None) -> dict:
    top = current_seq(db)
    try:
        after = int(since) if since else 0
    except ValueError:
        after = 0
    if after < 0 or after > top:
        after = 0
    size = get_settings().sync_page_size
    book = Book(db, user)
    if after == 0:
        book.id_of(book.me)  # a new phone always learns which record is "me"
    seen, gone = visible_groups(db, user)

    def queries(upper: int):
        window = lambda model: (model.seq > after, model.seq <= upper)  # noqa: E731
        return (
            db.query(Person).filter(Person.owner_id == user.id, *window(Person)),
            db.query(Group).filter(Group.id.in_(seen | gone), *window(Group)),
            db.query(Expense).filter(or_(Expense.group_id.in_(seen), (Expense.owner_id == user.id) & Expense.group_id.is_(None)), *window(Expense)),
            db.query(Settlement).filter(or_(Settlement.group_id.in_(seen), Settlement.owner_id == user.id), *window(Settlement)),
        )

    models = (Person, Group, Expense, Settlement)
    first = [query.order_by(model.seq).limit(size + 1).all() for query, model in zip(queries(top), models)]
    stamps = sorted(row.seq for rows in first for row in rows)
    has_more = len(stamps) > size
    # A page always ends on a whole change number, so records stamped together are never split across pages.
    upper = stamps[size - 1] if has_more else top
    people, groups, expenses, payments = [query.order_by(model.seq).all() for query, model in zip(queries(upper), models)] if has_more else first
    if has_more:
        has_more = any(row.seq > upper for rows in first for row in rows) or upper < top

    # Referenced groups travel on the same page as their expenses/settlements so a renamed group never arrives
    # after a dependent record at small page sizes. Supplemental context does not alter `upper` (the cursor).
    group_rows = {g.id: g for g in groups}
    referenced_groups = {e.group_id for e in expenses if e.group_id} | {s.group_id for s in payments if s.group_id}
    missing_group_ids = (referenced_groups & (seen | gone)) - set(group_rows)
    if missing_group_ids:
        for extra_group in db.query(Group).filter(Group.id.in_(missing_group_ids)):
            group_rows[extra_group.id] = extra_group

    out_groups = [{
        "id": g.id, "name": g.name, "emoji": g.emoji, "simplify_debts": g.simplify_debts, "archived": g.archived,
        "member_ids": [] if g.id in gone else sorted(book.id_of(m.canon) for m in db.query(GroupMember).filter(GroupMember.group_id == g.id, GroupMember.active.is_(True))),
        "trip_start_date": g.trip_start_date, "trip_end_date": g.trip_end_date, "updated_at": g.updated_at, "deleted": g.deleted or g.id in gone, "revision": g.revision,
    } for g in sorted(group_rows.values(), key=lambda g: (g.seq, g.id))]
    out_expenses = [{
        "id": e.id, "group_id": e.group_id, "title": e.title, "amount_minor": e.amount_minor, "currency": e.currency, "payer_id": book.id_of(e.payer),
        "split_method": e.split_method, "shares": [{"member_id": book.id_of(s["member"]), "owed_minor": s["owed_minor"], "split_value": s.get("split_value")} for s in e.shares],
        "date": e.date, "note": e.note, "source": e.source, "category": e.category,
        "items": None if e.items is None else [{"name": i["name"], "amount_minor": i["amount_minor"], "member_ids": [book.id_of(m) for m in i["members"]]} for i in e.items],
        "updated_at": e.updated_at, "deleted": e.deleted, "revision": e.revision,
    } for e in expenses]
    out_payments = [{
        "id": s.id, "group_id": s.group_id, "from_id": book.id_of(s.from_canon), "to_id": book.id_of(s.to_canon), "amount_minor": s.amount_minor, "currency": s.currency,
        "status": s.status, "utr": s.utr, "date": s.date, "note": s.note, "updated_at": s.updated_at, "deleted": s.deleted, "revision": s.revision,
    } for s in payments]

    # People come with every page that mentions them, whether or not they changed, so no record arrives before its people.
    mentioned = {pid for g in out_groups for pid in g["member_ids"]}
    mentioned |= {e["payer_id"] for e in out_expenses} | {s["member_id"] for e in out_expenses for s in e["shares"]}
    mentioned |= {pid for e in out_expenses for i in e["items"] or [] for pid in i["member_ids"]}
    mentioned |= {s["from_id"] for s in out_payments} | {s["to_id"] for s in out_payments}
    rows = {p.id: p for p in people}
    for pid in mentioned:
        rows.setdefault(pid, book.by_id[pid])
    connected = connected_users(db, user.id)
    my_entry = book.by_canon.get(book.me)
    out_people = []
    for person in sorted(rows.values(), key=lambda p: p.seq):
        if person.is_me and my_entry is not None and person.id != my_entry.id:
            continue  # exactly one record is "me"
        account = db.get(User, person.canon[2:]) if person.canon.startswith("u:") else None
        linked = account.id if account is not None and not person.is_me else None
        shown = person.is_me or (linked is not None and linked in connected)
        out_people.append({
            "id": person.id, "display_name": person.display_name, "is_me": person.is_me, "is_guest": not person.is_me and linked is None,
            "linked_user_id": linked, "username": account.username if account is not None and shown else None,
            "upi_vpa": (account.upi_vpa or person.upi_vpa) if account is not None and shown else (None if account is not None else person.upi_vpa),
            "updated_at": person.updated_at, "deleted": person.deleted, "revision": person.revision,
        })
    return {"cursor": str(upper), "people": out_people, "groups": out_groups, "expenses": out_expenses, "settlements": out_payments, "has_more": has_more}
