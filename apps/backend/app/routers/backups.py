"""Optional managed encrypted backups (private object storage, disabled by default).

The server never sees the passphrase or plaintext book: it validates only the locked envelope,
stores opaque objects under unique paths, keeps the newest N ready snapshots per owner, and
tracks durable cleanup rows so deletions and pruning survive transient storage failures or
account removal.
"""
import logging
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response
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
from ..security import current_user, require_terms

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


def _enqueue_cleanup(db: Session, object_path: str, reason: str) -> None:
    if db.query(BackupCleanup).filter(BackupCleanup.object_path == object_path).first() is None:
        db.add(BackupCleanup(object_path=object_path, reason=reason))


def _try_cleanup_paths(storage: BackupStorage, paths: list[str]) -> bool:
    """Attempts immediate object removal for the given paths; leaves retryable rows on failure."""
    all_done = True
    now = datetime.now(timezone.utc)
    for path in paths:
        try:
            storage.delete(path)
            commit_isolated(lambda iso, p=path: iso.query(BackupCleanup).filter(BackupCleanup.object_path == p).delete())
        except Exception as error:
            all_done = False
            msg = str(error)[:200]
            log.warning("Deferred backup object cleanup")

            def _mark_failed(iso: Session, p=path, m=msg, t=now):
                row = iso.query(BackupCleanup).filter(BackupCleanup.object_path == p).first()
                if row is not None:
                    row.attempts += 1
                    row.last_error = m
                    row.updated_at = t

            commit_isolated(_mark_failed)
    return all_done


def queue_owner_backup_deletion(db: Session, owner_id: str, reason: str = "account_deleted") -> list[str]:
    """Marks every non-deleted snapshot for `owner_id` deleted and queues durable object removal."""
    now = datetime.now(timezone.utc)
    rows = db.query(BackupSnapshot).filter(BackupSnapshot.owner_id == owner_id, BackupSnapshot.state != "deleted").all()
    paths: list[str] = []
    for row in rows:
        row.state = "deleted"
        row.updated_at = now
        _enqueue_cleanup(db, row.object_path, reason)
        paths.append(row.object_path)
    return paths


@router.get("/capabilities")
def capabilities(storage: BackupStorage = Depends(get_backup_storage)):
    settings = get_settings()
    return {
        "enabled": bool(storage.enabled),
        "supported_format": "locked-backup",
        "backup_version": 1,
        "max_bytes": settings.backup_max_bytes,
        "keep_count": settings.backup_keep_count,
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
    raw = await request.body()
    if not raw:
        raise HTTPException(422, "The backup file was empty.")
    if len(raw) > settings.backup_max_bytes:
        raise HTTPException(413, "That backup is too large for cloud storage. Save a local backup file instead.")
    try:
        version, sha = validate_locked_backup_envelope(raw)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error

    # Short isolated reservation so no DB transaction stays open while uploading bytes.
    def _reserve(iso: Session):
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
    if action == "conflict":
        raise HTTPException(409, "That backup request conflicts with an earlier one.")
    if action == "replay":
        response.status_code = 200
        return payload

    row: BackupSnapshot = payload
    try:
        storage.put(row.object_path, raw)
        remote_size = storage.head(row.object_path)
        if remote_size is None or (remote_size != 0 and remote_size != len(raw)):
            raise BackupStorageUnavailable("Backup verification failed after upload.")
    except Exception as error:
        def _fail_reservation(iso: Session):
            target = iso.get(BackupSnapshot, row.id)
            if target is not None and target.state == "pending":
                target.state = "failed"
                target.updated_at = datetime.now(timezone.utc)
            _enqueue_cleanup(iso, row.object_path, "failed")

        commit_isolated(_fail_reservation)
        raise HTTPException(503, "Could not save the backup right now. Please try again.") from error

    # Promote to ready and prune only after promotion succeeds, rechecking account existence.
    def _promote_and_prune(iso: Session):
        owner_exists = iso.get(User, user.id) is not None
        target = iso.get(BackupSnapshot, row.id)
        if target is None or not owner_exists or target.state in ("deleting", "deleted"):
            _enqueue_cleanup(iso, row.object_path, "account_deleted")
            return None, [row.object_path]
        target.state = "ready"
        target.updated_at = datetime.now(timezone.utc)
        ready_rows = (
            iso.query(BackupSnapshot)
            .filter(BackupSnapshot.owner_id == user.id, BackupSnapshot.state == "ready")
            .order_by(BackupSnapshot.created_at.desc(), BackupSnapshot.id.desc())
            .all()
        )
        pruned_paths: list[str] = []
        for old in ready_rows[settings.backup_keep_count :]:
            old.state = "deleted"
            old.updated_at = datetime.now(timezone.utc)
            _enqueue_cleanup(iso, old.object_path, "pruned")
            pruned_paths.append(old.object_path)
        return _snapshot_out(target), pruned_paths

    out, pruned_paths = commit_isolated(_promote_and_prune)
    if pruned_paths:
        _try_cleanup_paths(storage, pruned_paths)
    if out is None:
        raise HTTPException(409, "Account was removed before the backup finished.")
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
    try:
        data = storage.get(row.object_path)
    except BackupStorageUnavailable as error:
        raise HTTPException(503, "Could not download that backup right now.") from error
    if data is None:
        raise HTTPException(404, "That backup could not be found.")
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
        _enqueue_cleanup(iso, row.object_path, "deleted")
        return row.object_path

    path = commit_isolated(_hide)
    if path is None:
        raise HTTPException(404, "That backup could not be found.")
    cleaned = _try_cleanup_paths(storage, [path]) if storage.enabled else False
    return {"deleted": True, "cleanup": "completed" if cleaned else "pending"}


@router.delete("")
def delete_all_backups(
    confirm: bool = Query(default=False),
    user: User = Depends(current_user),
    storage: BackupStorage = Depends(get_backup_storage),
):
    if not confirm:
        raise HTTPException(400, "Confirm deletion before removing all cloud backups.")

    paths = commit_isolated(lambda iso: queue_owner_backup_deletion(iso, user.id, "deleted"))
    cleaned = _try_cleanup_paths(storage, paths) if (storage.enabled and paths) else (not paths)
    return {"deleted": True, "count": len(paths), "cleanup": "completed" if cleaned else "pending"}
