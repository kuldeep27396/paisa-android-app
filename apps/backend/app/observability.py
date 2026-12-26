"""Privacy-safe structured JSON logging for the Paisa backend.

Outputs one JSON object per line to stdout so Vercel runtime logs and local terminals can filter by
`request_id`, `vercel_id`, `route`, `status`, `user_id`, `event`, `reason`, and DB timings.

Never logs passwords, tokens, emails, phone numbers, UPI IDs, request/response bodies, SQL bound
parameters, receipts, PDFs, or backup contents.
"""
from __future__ import annotations

import json
import logging
import re
import sys
import time
import traceback
import uuid
from contextvars import ContextVar
from datetime import datetime, timezone
from typing import Any
from weakref import WeakSet

from sqlalchemy import event as sa_event
from sqlalchemy.engine import Engine

_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
_SQL_PARAMS_RE = re.compile(r"\[parameters:.*?\]", re.DOTALL | re.IGNORECASE)
_BEARER_RE = re.compile(r"(Bearer\s+)[A-Za-z0-9._~+/=-]+", re.IGNORECASE)
_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
_PG_KEY_VALUE_RE = re.compile(r"\(([A-Za-z0-9_]+)\)=\([^)]*\)")
_TOKEN_LINK_RE = re.compile(r"(/(?:reset-password|verify-email|invite)/)[^\s'\"\])}]+")
_SQL_TABLE_RE = re.compile(
    r"^\s*(?:SELECT\b.*?\bFROM|INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+\"?([a-zA-Z_][a-zA-Z0-9_]{0,39})\"?",
    re.IGNORECASE | re.DOTALL,
)
_SAFE_SQL_OPS = frozenset({"SELECT", "INSERT", "UPDATE", "DELETE", "BEGIN", "COMMIT", "ROLLBACK", "PRAGMA"})

_SAFE_KEYS = frozenset({
    "db_queries",
    "db_ms",
    "db_slowest_ms",
    "sql_op",
    "sql_table",
    "slow_query",
    "idempotency_present",
    "has_token",
    "has_password",
    "has_clerk_token",
    "token_kind",
    "refresh_revoked",
    "email_verified",
    "verified_refresh",
})
_SENSITIVE_KEY_PARTS = (
    "password",
    "passwd",
    "secret",
    "token",
    "authorization",
    "cookie",
    "email",
    "phone",
    "upi",
    "vpa",
    "passphrase",
    "cipher",
    "payload",
    "body",
    "image",
    "photo",
    "pdf",
    "statement",
    "transcript",
    "raw_text",
    "dsn",
    "database_url",
    "api_key",
    "jwt",
    "bearer",
    "refresh",
    "parameters",
    "params",
    "input",
    "query_string",
)

_request_ctx_var: ContextVar[dict[str, Any] | None] = ContextVar("paisa_request_ctx", default=None)

_attached_engines: WeakSet[Engine] = WeakSet()
_worker_requests = 0
_configured = False


def resolve_request_id(inbound: str | None) -> str:
    if inbound:
        candidate = inbound.strip()
        if _REQUEST_ID_RE.match(candidate):
            return candidate
    return uuid.uuid4().hex[:16]


def begin_request_context(request_id: str, vercel_id: str | None) -> tuple[Any, int, bool]:
    global _worker_requests
    _worker_requests += 1
    cold_start = _worker_requests == 1
    safe_vercel = vercel_id.strip()[:64] if vercel_id and vercel_id.strip() else None
    # Single mutable dict so FastAPI sync dependencies/handlers running in worker threads
    # (which shallow-copy ContextVar bindings) still publish user_id and DB timings to this request.
    ctx: dict[str, Any] = {
        "request_id": request_id,
        "vercel_id": safe_vercel,
        "user_id": None,
        "queries": 0,
        "duration_ms": 0.0,
        "slowest_ms": 0.0,
    }
    token = _request_ctx_var.set(ctx)
    return token, _worker_requests, cold_start


def end_request_context(token: Any) -> None:
    _request_ctx_var.reset(token)


def set_user_id(user_id: str | None) -> None:
    ctx = _request_ctx_var.get()
    if ctx is not None:
        ctx["user_id"] = user_id


def current_request_id() -> str | None:
    ctx = _request_ctx_var.get()
    return ctx["request_id"] if ctx is not None else None


def current_db_stats() -> dict[str, float | int]:
    ctx = _request_ctx_var.get()
    if ctx is None:
        return {"db_queries": 0, "db_ms": 0.0, "db_slowest_ms": 0.0}
    return {
        "db_queries": int(ctx["queries"]),
        "db_ms": round(float(ctx["duration_ms"]), 1),
        "db_slowest_ms": round(float(ctx["slowest_ms"]), 1),
    }


def redact_text(value: str, limit: int = 240) -> str:
    masked = _SQL_PARAMS_RE.sub("[parameters: <redacted>]", value)
    masked = _BEARER_RE.sub(r"\1<redacted>", masked)
    # Tracebacks can still carry addresses ("Key (email)=(a@b.com) already exists", SMTP errors) and token links.
    masked = _PG_KEY_VALUE_RE.sub(r"(\1)=(<redacted>)", masked)
    masked = _TOKEN_LINK_RE.sub(r"\1<redacted>", masked)
    return _EMAIL_RE.sub("<redacted>", masked)[:limit]


def _is_sensitive_key(key: str) -> bool:
    lowered = key.lower()
    if lowered in _SAFE_KEYS:
        return False
    return any(part in lowered for part in _SENSITIVE_KEY_PARTS)


def _sanitize_value(value: Any, depth: int = 0) -> Any:
    if depth >= 3:
        return "<truncated>"
    if value is None or isinstance(value, (bool, int, float)):
        return value
    if isinstance(value, str):
        return redact_text(value, limit=200)
    if isinstance(value, dict):
        return sanitize_fields(value, depth=depth + 1)
    if isinstance(value, (list, tuple)):
        return [_sanitize_value(item, depth=depth + 1) for item in list(value)[:20]]
    return redact_text(str(value), limit=120)


def sanitize_fields(fields: dict[str, Any], depth: int = 0) -> dict[str, Any]:
    clean: dict[str, Any] = {}
    for key, value in fields.items():
        if _is_sensitive_key(str(key)):
            clean[str(key)] = "<redacted>"
        else:
            clean[str(key)] = _sanitize_value(value, depth=depth)
    return clean


def route_label(request: Any) -> str:
    """Returns the route template (e.g. /api/v1/invites/{token}/claim), never raw token-bearing paths."""
    route = request.scope.get("route")
    path = getattr(route, "path", None)
    if isinstance(path, str) and path:
        return path
    raw_path = request.url.path
    if raw_path in ("/health", "/ready", "/docs", "/openapi.json"):
        return raw_path
    return "unmatched"


def _sql_summary(statement: str) -> tuple[str, str | None]:
    stripped = statement.lstrip()
    first = stripped.split(None, 1)[0].upper() if stripped else "OTHER"
    op = first if first in _SAFE_SQL_OPS else "OTHER"
    match = _SQL_TABLE_RE.match(stripped)
    table = match.group(1).lower() if match else None
    return op, table


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "ts": datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            "level": record.levelname,
            "logger": record.name,
        }
        event = getattr(record, "paisa_event", None)
        if event:
            payload["event"] = event
        else:
            payload["msg"] = redact_text(record.getMessage(), limit=300)

        ctx = _request_ctx_var.get()
        request_id = getattr(record, "paisa_request_id", None) or (ctx["request_id"] if ctx else None)
        if request_id:
            payload["request_id"] = request_id
        vercel_id = getattr(record, "paisa_vercel_id", None) or (ctx["vercel_id"] if ctx else None)
        if vercel_id:
            payload["vercel_id"] = vercel_id
        user_id = getattr(record, "paisa_user_id", None) or (ctx["user_id"] if ctx else None)
        if user_id:
            payload["user_id"] = user_id

        extra_fields = getattr(record, "paisa_fields", None)
        if isinstance(extra_fields, dict) and extra_fields:
            reserved = {"ts", "level", "logger", "event", "request_id", "vercel_id", "user_id"}
            safe = {k: v for k, v in sanitize_fields(extra_fields).items() if k not in reserved}
            payload.update(safe)

        if record.exc_info and record.exc_info[0] is not None:
            exc_type = record.exc_info[0].__name__
            payload["exc_type"] = exc_type
            tb_lines = traceback.format_exception(*record.exc_info)
            payload["traceback"] = redact_text("".join(tb_lines), limit=2000)

        return json.dumps(payload, separators=(",", ":"), ensure_ascii=True, default=str)


def configure_logging(level_name: str = "INFO") -> None:
    """Installs structured JSON stdout logging on the `paisa` logger hierarchy (idempotent)."""
    global _configured
    level = getattr(logging, (level_name or "INFO").upper(), logging.INFO)
    paisa_logger = logging.getLogger("paisa")
    paisa_logger.setLevel(level)
    paisa_logger.propagate = False
    if not _configured or not paisa_logger.handlers:
        handler = logging.StreamHandler(sys.stdout)
        handler.setFormatter(JsonFormatter())
        paisa_logger.handlers = [handler]
        _configured = True
    else:
        for handler in paisa_logger.handlers:
            handler.setLevel(level)


def log_event(logger: logging.Logger, level: int, event: str, *, exc_info: Any = None, **fields: Any) -> None:
    if not logger.isEnabledFor(level):
        return
    ctx = _request_ctx_var.get()
    extra: dict[str, Any] = {"paisa_event": event, "paisa_fields": fields}
    if ctx is not None:
        extra["paisa_request_id"] = ctx["request_id"]
        extra["paisa_vercel_id"] = ctx["vercel_id"]
        extra["paisa_user_id"] = ctx["user_id"]
    logger.log(level, event, exc_info=exc_info, extra=extra)


def attach_db_logging(engine: Engine, slow_query_ms: int = 500) -> None:
    """Records per-request query counts/timings and warns on slow statements without logging values."""
    if engine in _attached_engines:
        return
    _attached_engines.add(engine)
    db_log = logging.getLogger("paisa.db")

    @sa_event.listens_for(engine, "before_cursor_execute")
    def _before(_conn, _cursor, _statement, _parameters, context, _executemany):
        context._paisa_query_start = time.monotonic()

    @sa_event.listens_for(engine, "after_cursor_execute")
    def _after(_conn, _cursor, statement, _parameters, context, _executemany):
        started = getattr(context, "_paisa_query_start", None)
        if started is None:
            return
        elapsed_ms = (time.monotonic() - started) * 1000.0
        ctx = _request_ctx_var.get()
        if ctx is not None:
            ctx["queries"] = int(ctx["queries"]) + 1
            ctx["duration_ms"] = float(ctx["duration_ms"]) + elapsed_ms
            if elapsed_ms > float(ctx["slowest_ms"]):
                ctx["slowest_ms"] = elapsed_ms
        if elapsed_ms >= slow_query_ms:
            op, table = _sql_summary(statement)
            log_event(
                db_log,
                logging.WARNING,
                "db.slow_query",
                sql_op=op,
                sql_table=table,
                duration_ms=round(elapsed_ms, 1),
            )


def reset_worker_state_for_tests() -> None:
    global _worker_requests
    _worker_requests = 0
