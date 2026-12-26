"""Optional managed encrypted backups (private object storage, disabled by default).

The server never sees the passphrase or plaintext book: it validates only the locked envelope,
enforces Hobby-safe storage and operation caps, verifies SHA-256 on download, stores opaque objects
under unique paths, keeps the newest N ready snapshots per owner, and tracks durable cleanup rows
so deletions and pruning survive transient storage failures or account removal.
"""
import hashlib
import logging
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..backup_storage import (
    BackupStorage,
    BackupStorageUnavailable,
    get_backup_storage,
    validate_locked_backup_envelope,
)
from ..config import get_settings
from ..db import DbSession, commit_isolated
from ..models import BackupCleanup, BackupSnapshot, User, new_id
from ..observability import log_event
from ..security import current_user, rate_check, rate_hit, rate_record, require_terms

router = APIRouter(prefix="/api/v1/backups", tags=["backups"])
log = logging.getLogger("paisa.backups")


def _snapshot_out(row: BackupSnapshot) -> dict:
    return {
        "id": row.id,
        "format_version": row.format_version,
        "size_bytes": row.size_bytes,
        "sha256": row.sha256,
        "state": row.state,
        "created_at": row.created_at.isoformat(),
    }


def _enqueue_cleanup(db: Session, object_path: str, reason: str, object_url: str | None = None) -> None:
    existing = db.query(BackupCleanup).filter(BackupCleanup.object_path == object_path).first()
    if existing is None:
        db.add(BackupCleanup(object_path=object_path, object_url=object_url, reason=reason))
    elif object_url and not existing.object_url:
        existing.object_url = object_url


def _try_cleanup_targets(storage: BackupStorage, targets: list[tuple[str, str | None]]) -> bool:
    """Attempts immediate object removal; leaves retryable BackupCleanup rows on failure."""
    all_done = True
    now = datetime.now(timezone.utc)
    for path, url in targets:
        try:
            storage.delete(url or path)
            commit_isolated(lambda iso, p=path: iso.query(BackupCleanup).filter(BackupCleanup.object_path == p).delete())
        except Exception as error:
            all_done = False
            msg = str(error)[:200]
            log_event(log, logging.WARNING, "backup.cleanup_deferred", exc_type=error.__class__.__name__)

            def _mark_failed(iso: Session, p=path, m=msg, t=now):
                row = iso.query(BackupCleanup).filter(BackupCleanup.object_path == p).first()
                if row is not None:
                    row.attempts += 1
                    row.last_error = m
                    row.updated_at = t

            commit_isolated(_mark_failed)
    return all_done


def queue_owner_backup_deletion(db: Session, owner_id: str, reason: str = "account_deleted") -> list[tuple[str, str | None]]:
    """Marks every non-deleted snapshot for `owner_id` deleted and queues durable object removal."""
    now = datetime.now(timezone.utc)
    rows = db.query(BackupSnapshot).filter(BackupSnapshot.owner_id == owner_id, BackupSnapshot.state != "deleted").all()
    targets: list[tuple[str, str | None]] = []
    for row in rows:
        row.state = "deleted"
        row.updated_at = now
        _enqueue_cleanup(db, row.object_path, reason, row.object_url)
        targets.append((row.object_path, row.object_url))
    return targets


async def _read_bounded_body(request: Request, max_bytes: int) -> bytes:
    """Rejects oversized bodies via Content-Length and streaming cap before buffering in RAM."""
    cl = request.headers.get("content-length")
    if cl and cl.isdigit() and int(cl) > max_bytes:
        raise HTTPException(413, "That backup is too large for cloud storage. Save a local backup file or use Google Drive instead.")
    buf = bytearray()
    async for chunk in request.stream():
        if not chunk:
            continue
        buf.extend(chunk)
        if len(buf) > max_bytes:
            raise HTTPException(413, "That backup is too large for cloud storage. Save a local backup file or use Google Drive instead.")
    return bytes(buf)


@router.get("/capabilities")
def capabilities(storage: BackupStorage = Depends(get_backup_storage)):
    settings = get_settings()
    return {
        "enabled": bool(storage.enabled),
        "supported_format": "locked-backup",
        "backup_version": 1,
        "max_bytes": settings.backup_max_bytes,
        "keep_count": settings.backup_keep_count,
        "global_max_bytes": settings.backup_global_max_bytes,
        "uploads_per_user_per_day": settings.backup_uploads_per_user_per_day,
        "downloads_per_user_per_hour": settings.backup_downloads_per_user_per_hour,
    }


@router.get("")
def list_backups(db: DbSession, user: User = Depends(current_user)):
    rows = (
        db.query(BackupSnapshot)
        .filter(BackupSnapshot.owner_id == user.id, BackupSnapshot.state == "ready")
        .order_by(BackupSnapshot.created_at.desc(), BackupSnapshot.id.desc())
        .all()
    )
    return {"snapshots": [_snapshot_out(row) for row in rows]}


@router.post("", status_code=201)
async def create_backup(
    request: Request,
    response: Response,
    idempotency_key: str | None = Header(default=None),
    user: User = Depends(current_user),
    storage: BackupStorage = Depends(get_backup_storage),
):
    require_terms(user)
    if not storage.enabled:
        raise HTTPException(503, "Managed encrypted backup is not enabled on this server.")
    if not idempotency_key or not idempotency_key.strip():
        raise HTTPException(422, "An Idempotency-Key header is required to save a backup.")
    key = idempotency_key.strip()[:80]
    settings = get_settings()
    raw = await _read_bounded_body(request, settings.backup_max_bytes)
    if not raw:
        raise HTTPException(422, "The backup file was empty.")
    try:
        version, sha = validate_locked_backup_envelope(raw)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error

    # Check idempotency before spending rate-limit quota on an identical replay.
    def _check_existing(iso: Session):
        existing = iso.query(BackupSnapshot).filter(BackupSnapshot.owner_id == user.id, BackupSnapshot.idempotency_key == key).first()
        if existing is None:
            return ("none", None)
        if existing.sha256 != sha:
            return ("conflict", None)
        if existing.state == "ready":
            return ("replay", _snapshot_out(existing))
        if existing.state in ("deleting", "deleted"):
            return ("conflict", None)
        return ("retry", existing)

    existing_action, existing_payload = commit_isolated(_check_existing)
    if existing_action == "conflict":
        raise HTTPException(409, "That backup request conflicts with an earlier one.")
    if existing_action == "replay":
        response.status_code = 200
        return existing_payload

    try:
        rate_check(None, user.id, "backup_upload_user", settings.backup_uploads_per_user_per_day, 86400)
        rate_check(None, "global", "backup_upload_global", settings.backup_uploads_global_per_day, 86400)
    except HTTPException:
        raise HTTPException(
            429,
            "Cloud backup limit reached for today. Save a local backup file or use Google Drive instead.",
        )

    # Short isolated reservation enforces the global storage cap without holding a DB lock during upload.
    def _reserve(iso: Session):
        used = (
            iso.query(func.coalesce(func.sum(BackupSnapshot.size_bytes), 0))
            .filter(BackupSnapshot.state.in_(("pending", "ready")))
            .scalar()
            or 0
        )
        if int(used) + len(raw) > settings.backup_global_max_bytes:
            return ("full", None)
        existing = iso.query(BackupSnapshot).filter(BackupSnapshot.owner_id == user.id, BackupSnapshot.idempotency_key == key).first()
        if existing is not None:
            if existing.sha256 != sha:
                return ("conflict", None)
            if existing.state == "ready":
                return ("replay", _snapshot_out(existing))
            if existing.state in ("deleting", "deleted"):
                return ("conflict", None)
            return ("retry", existing)
        snap_id = new_id()
        row = BackupSnapshot(
            id=snap_id,
            owner_id=user.id,
            object_path=f"backups/{user.id}/{snap_id}.json",
            format_version=version,
            size_bytes=len(raw),
            sha256=sha,
            state="pending",
            idempotency_key=key,
        )
        iso.add(row)
        return ("created", row)

    action, payload = commit_isolated(_reserve)
    if action == "full":
        log_event(log, logging.WARNING, "backup.upload.full", size_bytes=len(raw))
        raise HTTPException(507, "Cloud backup storage is full right now. Save a local backup file or use Google Drive instead.")
    if action == "conflict":
        log_event(log, logging.WARNING, "backup.upload.conflict")
        raise HTTPException(409, "That backup request conflicts with an earlier one.")
    if action == "replay":
        log_event(log, logging.INFO, "backup.upload.replay", size_bytes=len(raw))
        response.status_code = 200
        return payload

    row: BackupSnapshot = payload
    object_url: str | None = None
    try:
        object_url, _written = storage.put(row.object_path, raw)
        remote_size = storage.head(object_url or row.object_path)
        if remote_size is None or (remote_size != 0 and remote_size != len(raw)):
            raise BackupStorageUnavailable("Backup verification failed after upload.")
    except Exception as error:
        log_event(log, logging.ERROR, "backup.upload.failed", snapshot_id=row.id, size_bytes=len(raw), exc_type=error.__class__.__name__)
        def _fail_reservation(iso: Session):
            target = iso.get(BackupSnapshot, row.id)
            if target is not None and target.state == "pending":
                target.state = "failed"
                target.object_url = object_url or target.object_url
                target.updated_at = datetime.now(timezone.utc)
            _enqueue_cleanup(iso, row.object_path, "failed", object_url)

        commit_isolated(_fail_reservation)
        raise HTTPException(503, "Could not save the backup right now. Please try again.") from error

    # Promote to ready and prune only after promotion succeeds, rechecking account existence.
    def _promote_and_prune(iso: Session):
        owner_exists = iso.get(User, user.id) is not None
        target = iso.get(BackupSnapshot, row.id)
        if target is None or not owner_exists or target.state in ("deleting", "deleted"):
            _enqueue_cleanup(iso, row.object_path, "account_deleted", object_url)
            return None, [(row.object_path, object_url)]
        target.state = "ready"
        target.object_url = object_url or target.object_url
        target.updated_at = datetime.now(timezone.utc)
        ready_rows = (
            iso.query(BackupSnapshot)
            .filter(BackupSnapshot.owner_id == user.id, BackupSnapshot.state == "ready")
            .order_by(BackupSnapshot.created_at.desc(), BackupSnapshot.id.desc())
            .all()
        )
        pruned_targets: list[tuple[str, str | None]] = []
        for old in ready_rows[settings.backup_keep_count :]:
            old.state = "deleted"
            old.updated_at = datetime.now(timezone.utc)
            _enqueue_cleanup(iso, old.object_path, "pruned", old.object_url)
            pruned_targets.append((old.object_path, old.object_url))
        return _snapshot_out(target), pruned_targets

    out, pruned_targets = commit_isolated(_promote_and_prune)
    if pruned_targets:
        _try_cleanup_targets(storage, pruned_targets)
    if out is None:
        log_event(log, logging.WARNING, "backup.upload.owner_removed", snapshot_id=row.id)
        raise HTTPException(409, "Account was removed before the backup finished.")
    # Count the upload only once it is stored and ready: failed or full-storage attempts keep the allowance.
    rate_record(None, user.id, "backup_upload_user")
    rate_record(None, "global", "backup_upload_global")
    log_event(log, logging.INFO, "backup.upload.ok", snapshot_id=row.id, size_bytes=len(raw), pruned_n=len(pruned_targets))
    return out


@router.get("/{snapshot_id}")
def download_backup(
    snapshot_id: str,
    db: DbSession,
    user: User = Depends(current_user),
    storage: BackupStorage = Depends(get_backup_storage),
):
    row = (
        db.query(BackupSnapshot)
        .filter(BackupSnapshot.id == snapshot_id, BackupSnapshot.owner_id == user.id, BackupSnapshot.state == "ready")
        .first()
    )
    if row is None:
        raise HTTPException(404, "That backup could not be found.")
    settings = get_settings()
    try:
        rate_hit(None, user.id, "backup_download_user", settings.backup_downloads_per_user_per_hour, 3600)
        rate_hit(None, "global", "backup_download_global", settings.backup_downloads_global_per_day, 86400)
    except HTTPException:
        raise HTTPException(429, "Too many backup downloads right now. Wait a while or use a local backup file.")
    try:
        data = storage.get(row.object_url or row.object_path)
    except BackupStorageUnavailable as error:
        log_event(log, logging.ERROR, "backup.download.storage_error", snapshot_id=row.id, exc_type=error.__class__.__name__)
        raise HTTPException(503, "Could not download that backup right now.") from error
    if data is None:
        log_event(log, logging.WARNING, "backup.download.missing_object", snapshot_id=row.id)
        raise HTTPException(404, "That backup could not be found.")
    if hashlib.sha256(data).hexdigest() != row.sha256:
        log_event(log, logging.ERROR, "backup.download.integrity_failed", snapshot_id=row.id)
        raise HTTPException(502, "That cloud backup failed an integrity check. Nothing on your phone was changed.")
    log_event(log, logging.INFO, "backup.download.ok", snapshot_id=row.id, size_bytes=len(data))
    return Response(content=data, media_type="application/json", headers={"Cache-Control": "no-store"})


@router.delete("/{snapshot_id}")
def delete_backup(
    snapshot_id: str,
    user: User = Depends(current_user),
    storage: BackupStorage = Depends(get_backup_storage),
):
    def _hide(iso: Session):
        row = iso.query(BackupSnapshot).filter(BackupSnapshot.id == snapshot_id, BackupSnapshot.owner_id == user.id, BackupSnapshot.state != "deleted").first()
        if row is None:
            return None
        row.state = "deleted"
        row.updated_at = datetime.now(timezone.utc)
        _enqueue_cleanup(iso, row.object_path, "deleted", row.object_url)
        return (row.object_path, row.object_url)

    target = commit_isolated(_hide)
    if target is None:
        raise HTTPException(404, "That backup could not be found.")
    cleaned = _try_cleanup_targets(storage, [target]) if storage.enabled else False
    cleanup_state = "completed" if cleaned else "pending"
    log_event(log, logging.INFO, "backup.delete", scope="single", snapshot_id=snapshot_id, cleanup=cleanup_state)
    return {"deleted": True, "cleanup": cleanup_state}


@router.delete("")
def delete_all_backups(
    confirm: bool = Query(default=False),
    user: User = Depends(current_user),
    storage: BackupStorage = Depends(get_backup_storage),
):
    if not confirm:
        raise HTTPException(400, "Confirm deletion before removing all cloud backups.")

    targets = commit_isolated(lambda iso: queue_owner_backup_deletion(iso, user.id, "deleted"))
    cleaned = _try_cleanup_targets(storage, targets) if (storage.enabled and targets) else (not targets)
    cleanup_state = "completed" if cleaned else "pending"
    log_event(log, logging.INFO, "backup.delete", scope="all", count=len(targets), cleanup=cleanup_state)
    return {"deleted": True, "count": len(targets), "cleanup": cleanup_state}
