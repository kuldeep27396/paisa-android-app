import logging
import time
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError, SQLAlchemyError

from .config import get_settings
from .db import Base, SessionLocal, engine
from .models import AiRead, Counter, EmailVerification, IdempotentAnswer, LoginAttempt, PasswordReset, RateHit, RefreshToken
from .observability import (
    attach_db_logging,
    begin_request_context,
    configure_logging,
    current_db_stats,
    current_request_id,
    end_request_context,
    log_event,
    resolve_request_id,
    route_label,
)
from .routers import admin, ai, auth, backups, card_bills, friends, invites, sync, users


@asynccontextmanager
async def lifespan(_app: FastAPI):
    settings = get_settings()
    if settings.database_url.startswith("sqlite"):
        # A local file needs no migration step. A real database is set up with `alembic upgrade head`.
        Base.metadata.create_all(engine)
        with SessionLocal() as db:
            if db.get(Counter, "sync") is None:
                db.add(Counter(name="sync", value=0))
                db.commit()
    try:
        tidy_up()
    except Exception:  # a database that is not migrated yet must not stop the server from saying so on /health
        logging.getLogger("paisa").exception("Could not clear old rows")
    yield


def tidy_up() -> None:
    """Clears rows that have no further use. Runs each time the server starts."""
    moment = datetime.now(timezone.utc)
    with SessionLocal() as db:
        db.query(IdempotentAnswer).filter(IdempotentAnswer.created_at < moment - timedelta(days=7)).delete()
        db.query(RefreshToken).filter(RefreshToken.expires_at < moment).delete()
        db.query(PasswordReset).filter(PasswordReset.expires_at < moment).delete()
        db.query(EmailVerification).filter(EmailVerification.expires_at < moment).delete()
        db.query(LoginAttempt).filter(LoginAttempt.created_at < moment - timedelta(days=1)).delete()
        db.query(AiRead).filter(AiRead.created_at < moment - timedelta(days=1)).delete()
        db.query(RateHit).filter(RateHit.created_at < moment - timedelta(days=1)).delete()
        db.commit()


def create_app() -> FastAPI:
    settings = get_settings()
    configure_logging(settings.log_level)
    attach_db_logging(engine, slow_query_ms=settings.slow_query_ms)
    http_log = logging.getLogger("paisa.http")
    app_log = logging.getLogger("paisa")
    # The API pages (/docs) are for development; a public server does not show them.
    public = settings.environment == "production"
    app = FastAPI(title="Paisa API", version="1.0.0", lifespan=lifespan, docs_url=None if public else "/docs", redoc_url=None, openapi_url=None if public else "/openapi.json")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=get_settings().origins,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "Idempotency-Key", "X-Reauth-Token", "X-Admin-Token", "X-Request-Id"],
        expose_headers=["X-Request-Id"],
    )

    def _apply_security_headers(headers, path: str, request_id: str) -> None:
        headers.setdefault("X-Content-Type-Options", "nosniff")
        headers.setdefault("Referrer-Policy", "no-referrer")
        headers.setdefault("X-Frame-Options", "DENY")
        headers["X-Request-Id"] = request_id
        if path.startswith(("/api/v1/auth/", "/api/v1/admin/", "/api/v1/backups", "/api/v1/card-bill-reviews")) or path == "/api/v1/users/me/export":
            headers["Cache-Control"] = "no-store"

    @app.middleware("http")
    async def _security_headers(request: Request, call_next):
        request_id = resolve_request_id(request.headers.get("x-request-id"))
        ctx_token, worker_req, cold_start = begin_request_context(
            request_id,
            request.headers.get("x-vercel-id"),
        )
        started = time.monotonic()
        path = request.url.path
        req_cl = request.headers.get("content-length")
        req_bytes = int(req_cl) if req_cl and req_cl.isdigit() else None
        user_agent = (request.headers.get("user-agent") or "").strip()[:80] or None
        idempotency_present = bool(request.headers.get("idempotency-key"))
        try:
            response = await call_next(request)
        except Exception:
            duration_ms = round((time.monotonic() - started) * 1000, 1)
            db_stats = current_db_stats()
            log_event(
                http_log,
                logging.ERROR,
                "http.unhandled",
                exc_info=True,
                method=request.method,
                route=route_label(request),
                status=500,
                duration_ms=duration_ms,
                cold_start=cold_start,
                worker_req=worker_req,
                req_bytes=req_bytes,
                idempotency_present=idempotency_present,
                client_agent=user_agent,
                **db_stats,
            )
            response = JSONResponse(status_code=500, content={"detail": "Something went wrong. Please try again."})
            _apply_security_headers(response.headers, path, request_id)
            return response
        else:
            duration_ms = round((time.monotonic() - started) * 1000, 1)
            _apply_security_headers(response.headers, path, request_id)
            res_cl = response.headers.get("content-length")
            res_bytes = int(res_cl) if res_cl and res_cl.isdigit() else None
            route = route_label(request)
            db_stats = current_db_stats()
            status = response.status_code
            is_slow = duration_ms >= settings.slow_request_ms
            if status >= 500:
                level = logging.ERROR
            elif status >= 400 and not (status == 404 and path in ("/docs", "/openapi.json")):
                level = logging.WARNING
            elif is_slow:
                level = logging.WARNING
            else:
                level = logging.INFO
            # Structured operational log only: route templates (no raw tokens), opaque user_id, timings, never bodies/PII.
            log_event(
                http_log,
                level,
                "http.request",
                method=request.method,
                route=route,
                status=status,
                duration_ms=duration_ms,
                slow=is_slow,
                cold_start=cold_start,
                worker_req=worker_req,
                req_bytes=req_bytes,
                res_bytes=res_bytes,
                idempotency_present=idempotency_present,
                client_agent=user_agent,
                **db_stats,
            )
            return response
        finally:
            end_request_context(ctx_token)

    @app.exception_handler(RequestValidationError)
    async def _not_accepted(request: Request, error: RequestValidationError):
        safe_errors = [{"where": [str(p) for p in e.get("loc", [])], "problem": e.get("msg"), "type": e.get("type")} for e in error.errors()]
        log_event(
            http_log,
            logging.WARNING,
            "validation.failed",
            method=request.method,
            route=route_label(request),
            error_count=len(safe_errors),
            errors=[{"where": e["where"], "type": e["type"]} for e in safe_errors[:10]],
        )
        # The app shows `detail` to the person when it is a plain sentence, so it is one. `errors` is for developers.
        return JSONResponse(status_code=422, content={"detail": "Some details were missing or not valid. Check them and try again.", "errors": [{"where": e["where"], "problem": e["problem"]} for e in safe_errors]})

    @app.exception_handler(IntegrityError)
    async def _integrity_conflict(request: Request, error: IntegrityError):
        orig = getattr(error, "orig", None)
        sqlstate = getattr(orig, "sqlstate", None) or getattr(orig, "pgcode", None)
        log_event(
            app_log,
            logging.WARNING,
            "db.integrity_conflict",
            method=request.method,
            route=route_label(request),
            exc_type=error.__class__.__name__,
            sqlstate=sqlstate,
        )
        return JSONResponse(status_code=409, content={"detail": "That change conflicts with another update. Refresh and try again."})

    @app.exception_handler(SQLAlchemyError)
    async def _persistence_unavailable(request: Request, error: SQLAlchemyError):
        orig = getattr(error, "orig", None)
        sqlstate = getattr(orig, "sqlstate", None) or getattr(orig, "pgcode", None)
        log_event(
            app_log,
            logging.ERROR,
            "db.error",
            exc_info=True,
            method=request.method,
            route=route_label(request),
            exc_type=error.__class__.__name__,
            sqlstate=sqlstate,
        )
        return JSONResponse(status_code=503, content={"detail": "Could not save that right now. Please try again."})

    @app.exception_handler(Exception)
    async def _unhandled_exception(request: Request, error: Exception):
        log_event(
            app_log,
            logging.ERROR,
            "http.unhandled",
            exc_info=True,
            method=request.method,
            route=route_label(request),
            exc_type=error.__class__.__name__,
        )
        request_id = current_request_id()
        headers = {"X-Request-Id": request_id} if request_id else {}
        return JSONResponse(status_code=500, content={"detail": "Something went wrong. Please try again."}, headers=headers)

    @app.get("/health", tags=["health"])
    def health():
        return {"ok": True}

    @app.get("/ready", tags=["health"])
    def ready():
        """Bounded readiness probe checking database connectivity and schema presence (no sensitive details)."""
        try:
            with SessionLocal() as db:
                db.execute(text("SELECT 1"))
                db.execute(text("SELECT value FROM counters WHERE name = 'sync'"))
        except Exception as error:
            log_event(http_log, logging.WARNING, "ready.failed", exc_type=error.__class__.__name__)
            return JSONResponse(status_code=503, content={"ready": False, "database": "unavailable"})
        return {"ready": True, "database": "ok"}

    for module in (auth, users, sync, friends, invites, ai, backups, card_bills, admin):
        app.include_router(module.router)
    return app


app = create_app()
