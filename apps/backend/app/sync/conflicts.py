"""Timestamp normalization, staleness detection, and optimistic revision conflict checks."""
from datetime import datetime, timezone

from sqlalchemy.orm import Session

from ..db import next_seq
from .identities import now_iso, refuse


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
