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
    # The API pages (/docs) are for development; a public server does not show them.
    public = settings.environment == "production"
    app = FastAPI(title="Paisa API", version="1.0.0", lifespan=lifespan, docs_url=None if public else "/docs", redoc_url=None, openapi_url=None if public else "/openapi.json")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=get_settings().origins,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "Idempotency-Key", "X-Reauth-Token", "X-Admin-Token"],
    )

    @app.middleware("http")
    async def _security_headers(request: Request, call_next):
        started = time.monotonic()
        response = await call_next(request)
        duration_ms = round((time.monotonic() - started) * 1000, 1)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Referrer-Policy", "no-referrer")
        response.headers.setdefault("X-Frame-Options", "DENY")
        path = request.url.path
        if path.startswith(("/api/v1/auth/", "/api/v1/admin/", "/api/v1/backups", "/api/v1/card-bill-reviews")) or path == "/api/v1/users/me/export":
            response.headers["Cache-Control"] = "no-store"
        # Low-cardinality operational measurement only: no bodies, query strings, tokens, emails or amounts.
        logging.getLogger("paisa.http").info(
            "method=%s status=%d duration_ms=%.1f",
            request.method,
            response.status_code,
            duration_ms,
        )
        return response

    @app.exception_handler(RequestValidationError)
    async def _not_accepted(_request: Request, error: RequestValidationError):
        # The app shows `detail` to the person when it is a plain sentence, so it is one. `errors` is for developers.
        return JSONResponse(status_code=422, content={"detail": "Some details were missing or not valid. Check them and try again.", "errors": [{"where": [str(p) for p in e.get("loc", [])], "problem": e.get("msg")} for e in error.errors()]})

    @app.exception_handler(IntegrityError)
    async def _integrity_conflict(_request: Request, _error: IntegrityError):
        logging.getLogger("paisa").warning("Database integrity conflict on request")
        return JSONResponse(status_code=409, content={"detail": "That change conflicts with another update. Refresh and try again."})

    @app.exception_handler(SQLAlchemyError)
    async def _persistence_unavailable(_request: Request, _error: SQLAlchemyError):
        logging.getLogger("paisa").exception("Database commit or query failed")
        return JSONResponse(status_code=503, content={"detail": "Could not save that right now. Please try again."})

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
        except Exception:
            logging.getLogger("paisa.http").warning("Readiness check failed")
            return JSONResponse(status_code=503, content={"ready": False, "database": "unavailable"})
        return {"ready": True, "database": "ok"}

    for module in (auth, users, sync, friends, invites, ai, backups, card_bills, admin):
        app.include_router(module.router)
    return app


app = create_app()
