import logging

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel
from sqlalchemy import and_, or_
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import DbSession
from ..idempotency import Once
from ..models import Friendship, User
from ..observability import log_event
from ..security import current_user, rate_hit, require_terms
from ..shapes import friend_out, lookup_out

router = APIRouter(prefix="/api/v1/friends", tags=["friends"])
log = logging.getLogger("paisa.friends")


def between(db: Session, a: str, b: str) -> Friendship | None:
    return db.query(Friendship).filter(or_(and_(Friendship.requester_id == a, Friendship.addressee_id == b), and_(Friendship.requester_id == b, Friendship.addressee_id == a))).first()


def make_friends(db: Session, a: str, b: str) -> None:
    """Used when an invite is claimed: the link itself was the request, and opening it the acceptance."""
    row = between(db, a, b)
    if row is None:
        db.add(Friendship(requester_id=a, addressee_id=b, status="accepted"))
    elif row.status != "blocked":
        row.status = "accepted"


def request_out(row: Friendship, viewer: User, db: Session) -> dict:
    outgoing = row.requester_id == viewer.id
    other = db.get(User, row.addressee_id if outgoing else row.requester_id)
    return {"id": row.id, "direction": "outgoing" if outgoing else "incoming", "user": lookup_out(other), "created_at": row.created_at.isoformat()}


@router.get("")
def friends(db: DbSession, user: User = Depends(current_user)):
    rows = db.query(Friendship).filter(Friendship.status == "accepted", or_(Friendship.requester_id == user.id, Friendship.addressee_id == user.id))
    others = [db.get(User, row.addressee_id if row.requester_id == user.id else row.requester_id) for row in rows]
    return [friend_out(other) for other in sorted((o for o in others if o is not None), key=lambda o: o.display_name.lower())]


@router.get("/requests")
def requests(db: DbSession, user: User = Depends(current_user)):
    rows = db.query(Friendship).filter(Friendship.status == "pending", or_(Friendship.requester_id == user.id, Friendship.addressee_id == user.id)).order_by(Friendship.created_at.desc())
    return [request_out(row, user, db) for row in rows]


class RequestIn(BaseModel):
    user_id: str


@router.post("/requests")
def send_request(body: RequestIn, db: DbSession, once: Once = Depends(), user: User = Depends(current_user)):
    earlier = once.earlier(db, user.id, "friend-request", body.model_dump())
    if earlier is not None:
        return earlier
    require_terms(user)
    rate_hit(db, user.id, "friend-request", get_settings().friend_requests_per_hour, 3600)
    other = db.get(User, body.user_id)
    if other is None or other.id == user.id:
        raise HTTPException(404, "That person could not be found.")
    row = between(db, user.id, other.id)
    if row is not None:
        if row.status == "accepted":
            raise HTTPException(409, "You are already friends.")
        if row.status == "pending" and row.requester_id != user.id:
            raise HTTPException(409, "They have already sent you a request. Accept it instead.")
        if row.status == "blocked":
            # Either person blocked the other. The answer gives nothing away, and the block stands.
            raise HTTPException(404, "That person could not be found.")
        if row.status != "pending":
            db.delete(row)
            db.flush()
            row = None
    if row is None:
        row = Friendship(requester_id=user.id, addressee_id=other.id, status="pending")
        db.add(row)
        db.flush()
    answer = request_out(row, user, db)
    log_event(log, logging.INFO, "friend.request", friend_request_id=answer["id"])
    return once.remember(db, user.id, "friend-request", {"id": answer["id"], "user": answer["user"], "created_at": answer["created_at"]}, body.model_dump())


@router.post("/requests/{request_id}/{answer}")
def answer_request(request_id: str, answer: str, db: DbSession, user: User = Depends(current_user)):
    if answer not in ("accept", "decline", "block"):
        raise HTTPException(404, "That could not be found.")
    row = db.get(Friendship, request_id)
    # Only the person who was asked can answer.
    if row is None or row.addressee_id != user.id:
        raise HTTPException(404, "That request could not be found.")
    if row.status == "accepted" and answer == "accept":
        return {"friend": friend_out(db.get(User, row.requester_id))}
    if row.status != "pending":
        raise HTTPException(409, "That request has already been answered.")
    row.status = {"accept": "accepted", "decline": "declined", "block": "blocked"}[answer]
    if answer == "block":
        row.blocked_by_id = user.id
    log_event(log, logging.INFO, "friend.answer", action=answer)
    return {"friend": friend_out(db.get(User, row.requester_id)) if answer == "accept" else None}


def set_blocked(db: Session, blocker: User, other: User) -> None:
    """Blocks from `blocker` to `other`, keeping whichever row already joins them so history stays one row."""
    row = between(db, blocker.id, other.id)
    if row is None:
        db.add(Friendship(requester_id=blocker.id, addressee_id=other.id, status="blocked", blocked_by_id=blocker.id))
    else:
        row.status = "blocked"
        row.blocked_by_id = blocker.id


@router.post("/block")
def block(body: RequestIn, db: DbSession, user: User = Depends(current_user)):
    """Blocks an accepted friend (or anyone): no new requests or invites either way. Shared history is untouched."""
    other = db.get(User, body.user_id)
    if other is None:
        raise HTTPException(404, "That person could not be found.")
    if other.id == user.id:
        raise HTTPException(422, "You cannot block yourself.")
    set_blocked(db, user, other)
    log_event(log, logging.INFO, "friend.block")
    return {"blocked": True}


@router.post("/unblock")
def unblock(body: RequestIn, db: DbSession, user: User = Depends(current_user)):
    """Lifts a block I made. A block the other person made is not mine to lift."""
    other = db.get(User, body.user_id)
    row = between(db, user.id, other.id) if other is not None else None
    # Blocks made before blocked_by existed were made by the person who was asked, i.e. the addressee.
    blocker = (row.blocked_by_id or row.addressee_id) if row is not None else None
    if row is None or row.status != "blocked" or blocker != user.id:
        raise HTTPException(404, "That person could not be found.")
    db.delete(row)
    log_event(log, logging.INFO, "friend.unblock")
    return {"blocked": False}


@router.delete("/requests/{request_id}", status_code=204)
def cancel_request(request_id: str, db: DbSession, user: User = Depends(current_user)):
    row = db.get(Friendship, request_id)
    if row is not None and row.requester_id == user.id and row.status == "pending":
        db.delete(row)
    elif row is not None and row.requester_id != user.id:
        raise HTTPException(404, "That request could not be found.")
    return Response(status_code=204)
