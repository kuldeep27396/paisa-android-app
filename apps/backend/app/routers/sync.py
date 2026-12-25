from fastapi import APIRouter, Body, Depends, HTTPException
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Settlement, User
from ..security import current_user, require_terms
from ..sync import PUSH, pull, user_key

router = APIRouter(prefix="/api/v1", tags=["sync"])


@router.put("/sync/{collection}/{record_id}")
def push(collection: str, record_id: str, body: dict = Body(...), user: User = Depends(current_user), db: Session = Depends(get_db)):
    """One record from the phone. Sending the same record again changes nothing, so a retry is always safe."""
    require_terms(user)
    handler = PUSH.get(collection)
    if handler is None:
        raise HTTPException(404, "That kind of record is not known.")
    if not record_id or len(record_id) > 64:
        raise HTTPException(422, "That record has no usable id.")
    return handler(db, user, record_id, body)


@router.get("/sync/pull")
def pull_changes(since: str | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return pull(db, user, since)


@router.get("/settlements/incoming")
def incoming(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Payments other people say they made to me, which I have not answered yet."""
    me = user_key(user.id)
    rows = db.query(Settlement).filter(Settlement.to_canon == me, Settlement.status == "PENDING_CONFIRMATION", Settlement.deleted.is_(False), Settlement.from_canon.like("u:%"), Settlement.from_canon != me).order_by(Settlement.date)
    return [{"id": s.id, "group_id": s.group_id, "from_user_id": s.from_canon[2:], "amount_minor": s.amount_minor, "date": s.date, "utr": s.utr} for s in rows]
