"""Push handlers taking a phone's records into canonical server state."""
from sqlalchemy.orm import Session

from ..db import next_seq
from ..models import Expense, Group, GroupMember, Person, Settlement, User
from .conflicts import check_expected_revision, is_stale, keep_server_copy, normalize_updated_at
from .identities import (
    SOURCES,
    SPLIT_METHODS,
    STATUSES,
    Book,
    connected_users,
    group_access,
    is_amount,
    is_day,
    refuse,
    relink,
    touch_group_records,
    user_key,
)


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
