import logging

from fastapi import APIRouter, Body, Depends, HTTPException
from pydantic import ValidationError
from sqlalchemy.orm import Session

from ..db import DbSession
from ..models import Settlement, User
from ..observability import log_event
from ..schemas.sync import IncomingSettlementOut, PUSH_SCHEMAS, SyncPullPage, SyncPushResult
from ..security import current_user, require_terms
from ..sync import PUSH, pull, user_key

router = APIRouter(prefix="/api/v1", tags=["sync"])
log = logging.getLogger("paisa.sync")


@router.put("/sync/{collection}/{record_id}", response_model=SyncPushResult, response_model_exclude_none=True)
def push(collection: str, record_id: str, db: DbSession, body: dict = Body(...), user: User = Depends(current_user)):
    """One record from the phone. Sending the same record again changes nothing, so a retry is always safe."""
    require_terms(user)
    handler = PUSH.get(collection)
    schema = PUSH_SCHEMAS.get(collection)
    if handler is None or schema is None:
        log_event(log, logging.WARNING, "sync.push", collection=collection[:32], outcome="unknown_collection")
        raise HTTPException(404, "That kind of record is not known.")
    if not record_id or len(record_id) > 64:
        log_event(log, logging.WARNING, "sync.push", collection=collection, outcome="invalid_id")
        raise HTTPException(422, "That record has no usable id.")
    try:
        validated = schema.model_validate(body)
    except ValidationError as error:
        log_event(log, logging.WARNING, "sync.push", collection=collection, outcome="validation_error", error_count=error.error_count())
        raise HTTPException(422, "Some details were missing or not valid. Check them and try again.") from error
    if validated.id is not None and validated.id != record_id:
        log_event(log, logging.WARNING, "sync.push", collection=collection, outcome="id_mismatch")
        raise HTTPException(422, "The record id in the body does not match the path.")
    result = handler(db, user, record_id, validated.model_dump(exclude_unset=True))
    log_event(
        log,
        logging.INFO,
        "sync.push",
        collection=collection,
        outcome="ok",
        deleted=bool(getattr(validated, "deleted", False)),
        revision=result.get("revision") if isinstance(result, dict) else None,
        conflict=bool(result.get("conflict")) if isinstance(result, dict) else False,
    )
    return result


@router.get("/sync/pull", response_model=SyncPullPage)
def pull_changes(db: DbSession, since: str | None = None, user: User = Depends(current_user)):
    page = pull(db, user, since)
    log_event(
        log,
        logging.INFO,
        "sync.pull",
        since=since,
        cursor=page["cursor"],
        has_more=page["has_more"],
        people_n=len(page["people"]),
        groups_n=len(page["groups"]),
        expenses_n=len(page["expenses"]),
        settlements_n=len(page["settlements"]),
    )
    return page


@router.get("/settlements/incoming", response_model=list[IncomingSettlementOut])
def incoming(db: DbSession, user: User = Depends(current_user)):
    """Payments other people say they made to me, which I have not answered yet."""
    me = user_key(user.id)
    rows = db.query(Settlement).filter(Settlement.to_canon == me, Settlement.status == "PENDING_CONFIRMATION", Settlement.deleted.is_(False), Settlement.from_canon.like("u:%"), Settlement.from_canon != me).order_by(Settlement.date).all()
    log_event(log, logging.INFO, "sync.incoming", count=len(rows))
    return [{"id": s.id, "group_id": s.group_id, "from_user_id": s.from_canon[2:], "amount_minor": s.amount_minor, "date": s.date, "utr": s.utr} for s in rows]
