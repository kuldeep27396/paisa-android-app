import os
import tempfile

# Set before the app is imported: tests run on a throwaway SQLite file, never on a real database.
# Set TEST_DATABASE_URL to run the same tests on PostgreSQL (an empty database: its tables are dropped and remade).
_DB = os.path.join(tempfile.mkdtemp(prefix="paisa-tests-"), "test.db")
os.environ["DATABASE_URL"] = os.environ.get("TEST_DATABASE_URL") or f"sqlite:///{_DB}"
os.environ["JWT_SECRET"] = "test-secret-that-is-long-enough-for-hs256"
os.environ["AI_PROVIDER"] = "none"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.db import Base, engine  # noqa: E402
from app.main import app  # noqa: E402


@pytest.fixture()
def client():
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    app.dependency_overrides.clear()
    with TestClient(app) as test_client:
        yield test_client


class Phone:
    """One signed-in phone: keeps its tokens and speaks to the API the way the app does."""

    def __init__(self, client: TestClient, email: str, name: str):
        self.client = client
        # Like the app's sign-up box: the new account has accepted the terms.
        answer = client.post("/api/v1/auth/signup", json={"email": email, "password": "correct horse", "display_name": name, "terms_accepted": True})
        assert answer.status_code == 200, answer.text
        body = answer.json()
        self.user = body["user"]
        self.id = body["user"]["id"]
        self.refresh_token = body["refresh_token"]
        self.headers = {"Authorization": f"Bearer {body['access_token']}"}
        self.cursor = None
        self.n = 0

    def get(self, path, **kw):
        return self.client.get(path, headers=self.headers, **kw)

    def post(self, path, json=None, **kw):
        self.n += 1
        return self.client.post(path, json=json or {}, headers={**self.headers, "Idempotency-Key": kw.pop("key", f"{self.id}-{self.n}")}, **kw)

    def patch(self, path, **kw):
        return self.client.patch(path, headers=self.headers, **kw)

    def put(self, collection, record_id, body):
        return self.client.put(f"/api/v1/sync/{collection}/{record_id}", json={"id": record_id, "deleted": False, **body}, headers=self.headers)

    def push(self, collection, record_id, body):
        answer = self.put(collection, record_id, body)
        assert answer.status_code == 200, answer.text
        return answer.json()

    def pull(self, fresh=False):
        """Everything since the last pull, following `has_more` like the app does."""
        page = {"people": [], "groups": [], "expenses": [], "settlements": []}
        since = None if fresh else self.cursor
        for _ in range(50):
            answer = self.get("/api/v1/sync/pull", params={"since": since} if since else None)
            assert answer.status_code == 200, answer.text
            body = answer.json()
            for name in page:
                page[name] += body[name]
            since = body["cursor"]
            if not body["has_more"]:
                break
        self.cursor = since
        return page

    def me_person(self, record_id="me"):
        self.push("people", record_id, {"display_name": self.user["display_name"], "is_me": True, "is_guest": False, "linked_user_id": None, "upi_vpa": None, "updated_at": "2026-12-01T00:00:00.000Z"})
        return record_id


def befriend(a: Phone, b: Phone):
    request = a.post("/api/v1/friends/requests", {"user_id": b.id})
    assert request.status_code == 200, request.text
    accepted = b.post(f"/api/v1/friends/requests/{request.json()['id']}/accept")
    assert accepted.status_code == 200, accepted.text


def expense(group_id, payer, shares, amount=120000, **extra):
    return {
        "group_id": group_id, "title": "Dinner", "amount_minor": amount, "currency": "INR", "payer_id": payer, "split_method": "equal",
        "shares": [{"member_id": member, "owed_minor": owed, "split_value": 1} for member, owed in shares.items()],
        "date": "2026-12-20", "note": None, "source": "manual", "category": "Food & Drink", "items": None, "updated_at": "2026-12-20T10:00:00.000Z", **extra,
    }


def group(members, name="Flat 4B", **extra):
    return {"name": name, "emoji": None, "simplify_debts": True, "archived": False, "member_ids": members, "trip_start_date": None, "trip_end_date": None, "updated_at": "2026-12-20T09:00:00.000Z", **extra}


def person(name, linked=None, **extra):
    return {"display_name": name, "is_me": False, "is_guest": linked is None, "linked_user_id": linked, "upi_vpa": None, "updated_at": "2026-12-20T08:00:00.000Z", **extra}


@pytest.fixture()
def asha(client):
    return Phone(client, "asha@example.com", "Asha")


@pytest.fixture()
def bala(client):
    return Phone(client, "bala@example.com", "Bala")


@pytest.fixture()
def chitra(client):
    return Phone(client, "chitra@example.com", "Chitra")
