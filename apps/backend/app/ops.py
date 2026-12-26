"""Idempotent operational maintenance CLI (Task 24).

Run on a schedule (e.g. cron) rather than relying solely on server startup:
  python -m app.ops cleanup
"""
import json
import logging
import sys
from datetime import datetime, timedelta, timezone

from sqlalchemy import func

from .backup_storage import get_backup_storage
from .db import SessionLocal
from .observability import log_event
from .models import (
    AiRead,
    BackupCleanup,
    BackupSnapshot,
    EmailVerification,
    IdempotentAnswer,
    LoginAttempt,
    PasswordReset,
    RateHit,
    RefreshToken,
)


def run_cleanup(retry_storage: bool = True) -> dict:
    moment = datetime.now(timezone.utc)
    removed: dict[str, int] = {}
    with SessionLocal() as db:
        removed["idempotent_answers"] = db.query(IdempotentAnswer).filter(IdempotentAnswer.created_at < moment - timedelta(days=7)).delete()
        removed["refresh_tokens"] = db.query(RefreshToken).filter(RefreshToken.expires_at < moment).delete()
        removed["password_resets"] = db.query(PasswordReset).filter(PasswordReset.expires_at < moment).delete()
        removed["email_verifications"] = db.query(EmailVerification).filter(EmailVerification.expires_at < moment).delete()
        removed["login_attempts"] = db.query(LoginAttempt).filter(LoginAttempt.created_at < moment - timedelta(days=1)).delete()
        removed["ai_reads"] = db.query(AiRead).filter(AiRead.created_at < moment - timedelta(days=1)).delete()
        removed["rate_hits"] = db.query(RateHit).filter(RateHit.created_at < moment - timedelta(days=1)).delete()
        # Retire stale pending backup reservations older than 1 hour into the durable cleanup queue.
        stale_pending = (
            db.query(BackupSnapshot)
            .filter(BackupSnapshot.state == "pending", BackupSnapshot.updated_at < moment - timedelta(hours=1))
            .all()
        )
        for snap in stale_pending:
            snap.state = "failed"
            snap.updated_at = moment
            if db.query(BackupCleanup).filter(BackupCleanup.object_path == snap.object_path).first() is None:
                db.add(BackupCleanup(object_path=snap.object_path, object_url=snap.object_url, reason="stale_pending"))
        removed["stale_backup_reservations"] = len(stale_pending)
        db.commit()

    storage_cleaned = 0
    if retry_storage:
        storage = get_backup_storage()
        if storage.enabled:
            with SessionLocal() as db:
                pending = db.query(BackupCleanup).order_by(BackupCleanup.updated_at).limit(50).all()
                for item in pending:
                    try:
                        storage.delete(item.object_url or item.object_path)
                        db.delete(item)
                        storage_cleaned += 1
                    except Exception as error:
                        item.attempts += 1
                        item.last_error = str(error)[:200]
                        item.updated_at = moment
                        log_event(logging.getLogger("paisa.ops"), logging.WARNING, "ops.cleanup_storage_error", exc_type=error.__class__.__name__)
                db.commit()

    with SessionLocal() as db:
        backlog = db.query(func.count(BackupCleanup.id)).scalar() or 0
    log_event(
        logging.getLogger("paisa.ops"),
        logging.INFO,
        "ops.cleanup",
        removed=removed,
        backup_objects_cleaned=storage_cleaned,
        backup_cleanup_backlog=int(backlog),
    )
    return {
        "ok": True,
        "ran_at": moment.isoformat(),
        "removed": removed,
        "backup_objects_cleaned": storage_cleaned,
        "backup_cleanup_backlog": int(backlog),
    }


def main() -> int:
    if len(sys.argv) < 2 or sys.argv[1] != "cleanup":
        print("Usage: python -m app.ops cleanup", file=sys.stderr)
        return 2
    result = run_cleanup()
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
