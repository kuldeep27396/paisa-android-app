"""Email addresses can be confirmed with an emailed link."""
import re
from datetime import datetime, timedelta, timezone

from sqlalchemy import select

from app.config import Settings
from app.db import SessionLocal
from app.mail import get_mailer
from app.main import app
from app.models import EmailVerification, User
from app.routers import auth as routers_auth
from app.routers.auth import get_clerk_verifier, get_clerk_user_lookup

from .conftest import Phone


def test_email_verification_flow(client):
    sent = []
    app.dependency_overrides[get_mailer] = lambda: lambda to, subject, text: sent.append(text)
    dana = Phone(client, "dana@example.com", "Dana")
    assert dana.user["email_verified"] is False
    assert client.post("/api/v1/auth/verify-email", headers=dana.headers).status_code == 204
    token = re.search(r"/verify-email/(\S+)", sent[0]).group(1)
    assert client.post("/api/v1/auth/verify-email/confirm", json={"token": token}).status_code == 204
    assert dana.get("/api/v1/users/me").json()["email_verified"] is True
    # The link works once.
    assert client.post("/api/v1/auth/verify-email/confirm", json={"token": token}).status_code == 400


def test_verify_email_says_so_when_email_is_not_set_up(client, asha):
    # conftest leaves get_mailer unset, which on this server means no SMTP: the route must say so plainly, not 500.
    answer = client.post("/api/v1/auth/verify-email", headers=asha.headers)
    assert answer.status_code == 400
    assert "email" in answer.json()["detail"].lower()


def test_verify_email_confirm_refuses_a_made_up_token(client):
    answer = client.post("/api/v1/auth/verify-email/confirm", json={"token": "nonsense-token-value"})
    assert answer.status_code == 400


def test_an_expired_verification_link_is_refused(client):
    sent = []
    app.dependency_overrides[get_mailer] = lambda: lambda to, subject, text: sent.append(text)
    dana = Phone(client, "dana@example.com", "Dana")
    assert client.post("/api/v1/auth/verify-email", headers=dana.headers).status_code == 204
    token = re.search(r"/verify-email/(\S+)", sent[0]).group(1)
    with SessionLocal() as db:
        row = db.scalar(select(EmailVerification))
        row.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        db.commit()
    assert client.post("/api/v1/auth/verify-email/confirm", json={"token": token}).status_code == 400


def test_verify_email_is_limited_per_hour(client, monkeypatch):
    sent = []
    app.dependency_overrides[get_mailer] = lambda: lambda to, subject, text: sent.append(text)
    monkeypatch.setattr(routers_auth, "get_settings", lambda: Settings(email_verifies_per_hour=1))
    dana = Phone(client, "dana@example.com", "Dana")
    assert client.post("/api/v1/auth/verify-email", headers=dana.headers).status_code == 204
    assert client.post("/api/v1/auth/verify-email", headers=dana.headers).status_code == 429


def test_clerk_sign_in_marks_a_returning_account_verified(client):
    app.dependency_overrides[get_clerk_verifier] = lambda: lambda token: {"sub": "c-123", "email": "dev@example.com", "email_verified": True}
    app.dependency_overrides[get_clerk_user_lookup] = lambda: lambda sub: {"email": "dev@example.com", "name": "Dev", "email_verified": True}
    first = client.post("/api/v1/auth/clerk", json={"token": "x"}).json()
    assert first["user"]["email_verified"] is True
    assert first["user"]["provider"] == "clerk"
    assert first["user"]["clerk_id"] == "c-123"
    # A row from before Clerk confirmed the address: the next sign-in repairs it.
    with SessionLocal() as db:
        user = db.get(User, first["user"]["id"])
        user.email_verified = False
        db.commit()
    second = client.post("/api/v1/auth/clerk", json={"token": "x"}).json()
    assert second["user"]["id"] == first["user"]["id"]
    assert second["user"]["email_verified"] is True


def test_an_unverified_clerk_email_does_not_confirm_the_account(client):
    app.dependency_overrides[get_clerk_verifier] = lambda: lambda token: {"sub": "c-456"}
    app.dependency_overrides[get_clerk_user_lookup] = lambda: lambda sub: {"email": "new@example.com", "name": "New", "email_verified": False}
    body = client.post("/api/v1/auth/clerk", json={"token": "x"}).json()
    assert body["user"]["email"] == "new@example.com"
    assert body["user"]["email_verified"] is False
