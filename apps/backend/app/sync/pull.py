"""Pull feed builder with whole-change page boundaries and bundled referenced groups/people."""
from sqlalchemy import or_
from sqlalchemy.orm import Session

from ..db import current_seq
from ..models import Expense, Group, GroupMember, Person, Settlement, User
from .identities import Book, connected_users, user_key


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
    from . import get_settings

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
