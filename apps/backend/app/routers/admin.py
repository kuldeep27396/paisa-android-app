"""Owner-operated queues: website deletion requests and reports.

These endpoints exist only when ADMIN_TOKEN is set on the server, and answer 404 to every other
caller, so their existence is not advertised. The token is the owner's; it is never sent to the
app. Fulfilling a deletion request reuses the same rules as deleting from inside the app, and is
only done after the owner has confirmed, outside this API, that the requester owns the account
(see docs/beta-operations.md).
"""
import logging
import secrets
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import DbSession
from ..models import DeletionRequest, Report, User
from ..observability import log_event
from ..ops import run_cleanup
from .friends import set_blocked
from .users import delete_account

router = APIRouter(prefix="/api/v1/admin", tags=["admin"])
log = logging.getLogger("paisa.admin")


def owner_only(x_admin_token: str | None = Header(default=None)) -> None:
    configured = get_settings().admin_token
    if not configured or not x_admin_token or not secrets.compare_digest(x_admin_token, configured):
        log_event(log, logging.WARNING, "admin.denied", configured=bool(configured))
        raise HTTPException(404, "That could not be found.")


def deletion_out(row: DeletionRequest) -> dict:
    return {
        "id": row.id, "email": row.email, "username": row.username, "reason": row.reason,
        "status": row.status, "created_at": row.created_at.isoformat(),
        "fulfilled_at": row.fulfilled_at.isoformat() if row.fulfilled_at else None,
    }


@router.get("/deletion-requests")
def list_deletions(db: DbSession, status: str = Query(default="pending", max_length=16), _: None = Depends(owner_only)):
    rows = db.query(DeletionRequest).filter(DeletionRequest.status == status).order_by(DeletionRequest.created_at).limit(100).all()
    return [deletion_out(row) for row in rows]


@router.post("/deletion-requests/{request_id}/fulfill")
def fulfill_deletion(request_id: str, db: DbSession, _: None = Depends(owner_only)):
    """Deletes the account the request names, with the same rules as an in-app deletion."""
    row = db.get(DeletionRequest, request_id)
    if row is None:
        raise HTTPException(404, "That request could not be found.")
    if row.status != "pending":
        raise HTTPException(409, "That request has already been handled.")
    user = db.query(User).filter(User.email == row.email).first()
    if user is None:
        raise HTTPException(409, "No account uses that email address. Reject the request, or check its details with the requester.")
    if row.username and (user.username or "").lower() != row.username.lower():
        raise HTTPException(409, "The username on the request does not match that account. Check it with the requester first.")
    handled_id = user.id
    delete_account(db, user)
    row.status = "fulfilled"
    row.fulfilled_at = datetime.now(timezone.utc)
    row.handled_user_id = handled_id
    log_event(log, logging.INFO, "admin.deletion.fulfilled", deletion_id=row.id, handled_user_id=handled_id)
    return deletion_out(row)


@router.post("/deletion-requests/{request_id}/reject")
def reject_deletion(request_id: str, db: DbSession, _: None = Depends(owner_only)):
    row = db.get(DeletionRequest, request_id)
    if row is None:
        raise HTTPException(404, "That request could not be found.")
    if row.status != "pending":
        raise HTTPException(409, "That request has already been handled.")
    row.status = "rejected"
    log_event(log, logging.INFO, "admin.deletion.rejected", deletion_id=row.id)
    return deletion_out(row)


def report_out(row: Report) -> dict:
    return {
        "id": row.id, "reporter_id": row.reporter_id, "target_user_id": row.target_user_id,
        "kind": row.kind, "reference_id": row.reference_id, "details": row.details,
        "status": row.status, "created_at": row.created_at.isoformat(),
    }


@router.get("/reports")
def list_reports(db: DbSession, status: str = Query(default="pending", max_length=16), _: None = Depends(owner_only)):
    rows = db.query(Report).filter(Report.status == status).order_by(Report.created_at).limit(100).all()
    return [report_out(row) for row in rows]


class ResolveIn(BaseModel):
    action: str = Field(pattern="^(dismissed|blocked)$")


@router.post("/reports/{report_id}/resolve")
def resolve_report(report_id: str, body: ResolveIn, db: DbSession, _: None = Depends(owner_only)):
    row = db.get(Report, report_id)
    if row is None:
        raise HTTPException(404, "That report could not be found.")
    if row.status != "pending":
        raise HTTPException(409, "That report has already been handled.")
    if body.action == "blocked" and row.target_user_id and row.target_user_id != row.reporter_id:
        target = db.get(User, row.target_user_id)
        reporter = db.get(User, row.reporter_id)
        if target is not None and reporter is not None:
            set_blocked(db, reporter, target)
    row.status = body.action
    log_event(log, logging.INFO, "admin.report.resolved", report_id=row.id, action=body.action)
    return report_out(row)


@router.post("/ops/cleanup")
def trigger_ops_cleanup(_: None = Depends(owner_only)):
    return run_cleanup(retry_storage=True)
