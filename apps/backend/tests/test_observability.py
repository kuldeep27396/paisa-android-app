"""Tests for privacy-safe structured JSON logging and request correlation."""
import json
import logging

from fastapi.testclient import TestClient

from app.main import app
from app.observability import (
    JsonFormatter,
    attach_db_logging,
    begin_request_context,
    end_request_context,
    log_event,
    redact_text,
    reset_worker_state_for_tests,
    resolve_request_id,
    sanitize_fields,
)
from app.routers.auth import get_clerk_verifier

from .conftest import Phone


def _parse_json_logs(records: list[logging.LogRecord]) -> list[dict]:
    formatter = JsonFormatter()
    return [json.loads(formatter.format(r)) for r in records]


def _capture_paisa(monkeypatch):
    """Captures LogRecords emitted under `paisa.*` without disabling the real handler."""
    captured: list[logging.LogRecord] = []

    class _ListHandler(logging.Handler):
        def emit(self, record: logging.LogRecord) -> None:
            captured.append(record)

    handler = _ListHandler()
    logger = logging.getLogger("paisa")
    logger.addHandler(handler)
    monkeypatch.setattr(handler, "level", logging.DEBUG)
    return captured, lambda: logger.removeHandler(handler)


def test_request_id_echo_and_validation(client, monkeypatch):
    reset_worker_state_for_tests()
    captured, cleanup = _capture_paisa(monkeypatch)
    try:
        r1 = client.get("/health", headers={"X-Request-Id": "phone-req_01.abc", "X-Vercel-Id": "bom1::abc123"})
        assert r1.status_code == 200
        assert r1.headers["X-Request-Id"] == "phone-req_01.abc"

        # Unsafe inbound header is replaced rather than echoed or logged verbatim.
        r2 = client.get("/health", headers={"X-Request-Id": "bad\nvalue with spaces!"})
        assert r2.status_code == 200
        assert r2.headers["X-Request-Id"] != "bad\nvalue with spaces!"
        assert len(r2.headers["X-Request-Id"]) == 16

        events = _parse_json_logs(captured)
        http_events = [e for e in events if e.get("event") == "http.request"]
        assert len(http_events) == 2
        assert http_events[0]["request_id"] == "phone-req_01.abc"
        assert http_events[0]["vercel_id"] == "bom1::abc123"
        assert http_events[0]["cold_start"] is True
        assert http_events[0]["route"] == "/health"
        assert http_events[0]["status"] == 200
        assert http_events[1]["cold_start"] is False
        assert http_events[1]["request_id"] == r2.headers["X-Request-Id"]
    finally:
        cleanup()


def test_route_template_never_logs_raw_invite_token(client, monkeypatch):
    captured, cleanup = _capture_paisa(monkeypatch)
    try:
        secret_token = "super-secret-invite-tok-987654"
        res = client.get(f"/api/v1/invites/{secret_token}")
        assert res.status_code == 404
        raw_dump = json.dumps(_parse_json_logs(captured))
        assert secret_token not in raw_dump
        http_events = [e for e in _parse_json_logs(captured) if e.get("event") == "http.request"]
        assert http_events[-1]["route"] == "/api/v1/invites/{token}"
        assert http_events[-1]["status"] == 404
    finally:
        cleanup()


def test_auth_sync_and_db_metrics_without_pii(client, monkeypatch):
    captured, cleanup = _capture_paisa(monkeypatch)
    try:
        asha = Phone(client, "private-asha@example.com", "Asha")
        asha.me_person()
        res = asha.get("/api/v1/sync/pull")
        assert res.status_code == 200
        bad = client.post("/api/v1/auth/login", json={"email": "private-asha@example.com", "password": "wrong-password-123"})
        assert bad.status_code == 401

        events = _parse_json_logs(captured)
        raw_dump = json.dumps(events)
        assert "private-asha@example.com" not in raw_dump
        assert "wrong-password-123" not in raw_dump
        assert "correct horse" not in raw_dump
        assert asha.headers["Authorization"].split()[1] not in raw_dump

        pull_events = [e for e in events if e.get("event") == "sync.pull"]
        assert pull_events and pull_events[-1]["user_id"] == asha.id
        assert pull_events[-1]["people_n"] >= 1

        pull_http = [e for e in events if e.get("event") == "http.request" and e.get("route") == "/api/v1/sync/pull"]
        assert pull_http and pull_http[-1]["db_queries"] >= 1
        assert pull_http[-1]["user_id"] == asha.id
        assert isinstance(pull_http[-1]["db_ms"], (int, float))

        login_fail = [e for e in events if e.get("event") == "auth.login.failed"]
        assert login_fail and login_fail[-1]["reason"] == "bad_password"
        assert login_fail[-1]["failures"] == 1
    finally:
        cleanup()


def test_clerk_verify_failure_logs_reason_without_token(client, monkeypatch):
    def _fail(_token: str):
        raise ValueError("Not a Clerk session token.")

    app.dependency_overrides[get_clerk_verifier] = lambda: _fail
    captured, cleanup = _capture_paisa(monkeypatch)
    try:
        tok = "eyJhbGciOiJSUzI1NiJ9.secret-clerk-payload.sig"
        res = client.post("/api/v1/auth/clerk", json={"token": tok})
        assert res.status_code == 401
        events = _parse_json_logs(captured)
        assert tok not in json.dumps(events)
        failures = [e for e in events if e.get("event") == "auth.clerk.verify_failed"]
        assert failures and failures[-1]["reason"] == "Not a Clerk session token."
        assert failures[-1]["exc_type"] == "ValueError"
    finally:
        app.dependency_overrides.clear()
        cleanup()


def test_validation_error_logs_field_locations_without_input(client, monkeypatch):
    captured, cleanup = _capture_paisa(monkeypatch)
    try:
        res = client.post("/api/v1/auth/signup", json={"email": "not-an-email", "password": "pw", "display_name": ""})
        assert res.status_code == 422
        events = _parse_json_logs(captured)
        raw_dump = json.dumps(events)
        assert "not-an-email" not in raw_dump
        val_events = [e for e in events if e.get("event") == "validation.failed"]
        assert val_events and val_events[-1]["error_count"] >= 1
        assert val_events[-1]["route"] == "/api/v1/auth/signup"
    finally:
        cleanup()


def test_sanitize_fields_and_sql_redaction():
    clean = sanitize_fields({
        "email": "user@example.com",
        "password": "pw",
        "refresh_token": "tok",
        "token_kind": "access",
        "db_queries": 4,
        "refresh_revoked": True,
    })
    assert clean["email"] == "<redacted>"
    assert clean["password"] == "<redacted>"
    assert clean["refresh_token"] == "<redacted>"
    assert clean["token_kind"] == "access"
    assert clean["db_queries"] == 4
    assert clean["refresh_revoked"] is True

    masked = redact_text("OperationalError: failed [parameters: {'email': 'a@b.com'}] Bearer abc.def.ghi")
    assert "a@b.com" not in masked
    assert "abc.def.ghi" not in masked
    assert "[parameters: <redacted>]" in masked
    assert "Bearer <redacted>" in masked

    # Traceback-shaped leaks: Postgres conflict detail, an SMTP refusal dict, and a reset link token.
    leaky = (
        'IntegrityError: (psycopg.errors.UniqueViolation) duplicate key value violates unique constraint "users_email_key"\n'
        "DETAIL:  Key (email)=(private-asha@example.com) already exists.\n"
        "smtplib.SMTPRecipientsRefused: {'rohan@example.org': (550, b'5.1.1 mailbox unavailable')}\n"
        "open https://paisa-pals.vercel.app/reset-password/abcSECREToken123 within 30 minutes"
    )
    masked = redact_text(leaky, limit=2000)
    assert "private-asha@example.com" not in masked
    assert "rohan@example.org" not in masked
    assert "abcSECREToken123" not in masked
    assert "Key (email)" in masked
    assert resolve_request_id(None)


def test_reserved_keys_cannot_be_shadowed_and_unhandled_error_returns_request_id(monkeypatch):
    captured, cleanup = _capture_paisa(monkeypatch)
    tokens = begin_request_context("http-req-123", "iad1::999")
    try:
        log_event(logging.getLogger("paisa.test"), logging.INFO, "friend.request", request_id="shadowed-id", friend_request_id="fr-1")
    finally:
        end_request_context(tokens[0])
    try:
        events = _parse_json_logs(captured)
        assert events[-1]["request_id"] == "http-req-123"
        assert events[-1]["friend_request_id"] == "fr-1"

        @app.get("/_test_boom")
        def _boom():
            raise RuntimeError("boom secret [parameters: {'ssn': 'ssn-secret-value'}]")

        with TestClient(app, raise_server_exceptions=False) as tc:
            res = tc.get("/_test_boom", headers={"X-Request-Id": "boom-req-1"})
        assert res.status_code == 500
        assert res.headers["X-Request-Id"] == "boom-req-1"
        assert res.json() == {"detail": "Something went wrong. Please try again."}
        events = _parse_json_logs(captured)
        unhandled = [e for e in events if e.get("event") == "http.unhandled"]
        assert unhandled and unhandled[-1]["request_id"] == "boom-req-1"
        assert unhandled[-1]["exc_type"] == "RuntimeError"
        assert "ssn-secret-value" not in json.dumps(unhandled[-1])
    finally:
        app.router.routes = [r for r in app.router.routes if getattr(r, "path", None) != "/_test_boom"]
        cleanup()


def test_attach_db_logging_is_idempotent():
    from app.db import engine

    attach_db_logging(engine, slow_query_ms=500)
    attach_db_logging(engine, slow_query_ms=500)
