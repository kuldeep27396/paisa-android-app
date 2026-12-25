"""Transaction boundary guarantees: writes commit before any 2xx response is sent,
commit failures return retryable errors without partial rows, and rate/login counters survive rollbacks."""
from fastapi.testclient import TestClient
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session

from app.db import SessionLocal
from app.main import app
from app.models import Expense, IdempotentAnswer, LoginAttempt


def test_commit_failure_returns_503_and_leaves_no_partial_rows(client, asha, monkeypatch):
    me = asha.me_person()
    original_commit = Session.commit
    fail_next = {"enabled": True}

    def flaky_commit(self):
        if fail_next["enabled"]:
            fail_next["enabled"] = False
            raise OperationalError("COMMIT", {}, RuntimeError("simulated database outage"))
        return original_commit(self)

    monkeypatch.setattr(Session, "commit", flaky_commit)
    no_raise = TestClient(app, raise_server_exceptions=False)
    response = no_raise.put(
        "/api/v1/sync/expenses/exp-tx-1",
        json={
            "id": "exp-tx-1",
            "deleted": False,
            "group_id": None,
            "title": "Dinner",
            "amount_minor": 120000,
            "currency": "INR",
            "payer_id": me,
            "split_method": "equal",
            "shares": [{"member_id": me, "owed_minor": 120000, "split_value": 1}],
            "date": "2026-12-20",
            "note": None,
            "source": "manual",
            "category": "Food & Drink",
            "items": None,
            "updated_at": "2026-12-20T10:00:00.000Z",
        },
        headers=asha.headers,
    )
    assert response.status_code == 503
    assert "simulated" not in response.text
    assert response.json()["detail"]

    with SessionLocal() as db:
        assert db.get(Expense, "exp-tx-1") is None

    # A clean retry persists the record once.
    retry = no_raise.put(
        "/api/v1/sync/expenses/exp-tx-1",
        json={
            "id": "exp-tx-1",
            "deleted": False,
            "group_id": None,
            "title": "Dinner",
            "amount_minor": 120000,
            "currency": "INR",
            "payer_id": me,
            "split_method": "equal",
            "shares": [{"member_id": me, "owed_minor": 120000, "split_value": 1}],
            "date": "2026-12-20",
            "note": None,
            "source": "manual",
            "category": "Food & Drink",
            "items": None,
            "updated_at": "2026-12-20T10:00:00.000Z",
        },
        headers=asha.headers,
    )
    assert retry.status_code == 200
    with SessionLocal() as db:
        assert db.get(Expense, "exp-tx-1") is not None


def test_idempotent_write_commit_failure_stores_no_cached_success(client, asha, bala, monkeypatch):
    original_commit = Session.commit
    fail_next = {"enabled": True}

    def flaky_commit(self):
        if fail_next["enabled"]:
            fail_next["enabled"] = False
            raise IntegrityError("COMMIT", {}, RuntimeError("unique race"))
        return original_commit(self)

    monkeypatch.setattr(Session, "commit", flaky_commit)
    no_raise = TestClient(app, raise_server_exceptions=False)
    res = no_raise.post(
        "/api/v1/friends/requests",
        json={"user_id": bala.id},
        headers={**asha.headers, "Idempotency-Key": "tx-friend-key"},
    )
    assert res.status_code == 409
    with SessionLocal() as db:
        assert db.get(IdempotentAnswer, (asha.id, "tx-friend-key")) is None

    # Retrying with the same key after the transient conflict succeeds once.
    ok = no_raise.post(
        "/api/v1/friends/requests",
        json={"user_id": bala.id},
        headers={**asha.headers, "Idempotency-Key": "tx-friend-key"},
    )
    assert ok.status_code == 200
    with SessionLocal() as db:
        assert db.get(IdempotentAnswer, (asha.id, "tx-friend-key")) is not None


def test_failed_login_attempt_persists_independently(client, asha):
    wrong = client.post("/api/v1/auth/login", json={"email": asha.user["email"], "password": "wrong"})
    assert wrong.status_code == 401
    with SessionLocal() as db:
        assert db.query(LoginAttempt).filter(LoginAttempt.email == asha.user["email"]).count() == 1
