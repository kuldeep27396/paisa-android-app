"""Terms acceptance, blocking, reports, the deletion queue and the abuse ceilings."""
from types import SimpleNamespace

from app.main import app
from app.routers.auth import get_clerk_verifier, get_clerk_user_lookup

from .conftest import Phone, befriend, person


def signup(client, email, **extra):
    return client.post("/api/v1/auth/signup", json={"email": email, "password": "correct horse", "display_name": "New", **extra})


def test_terms_gate_blocks_sync_and_requests_until_accepted(client, bala):
    answer = signup(client, "new@example.com")
    assert answer.status_code == 200 and answer.json()["user"]["terms_accepted_at"] is None
    phone = Phone.__new__(Phone)
    phone.client, phone.id = client, answer.json()["user"]["id"]
    phone.headers = {"Authorization": f"Bearer {answer.json()['access_token']}"}
    phone.n = 0
    # Syncing and asking to be friends both wait for the terms.
    assert phone.put("people", "me", person("New", None, is_me=True)).status_code == 403
    assert phone.post("/api/v1/friends/requests", {"user_id": bala.id}).status_code == 403
    accepted = phone.post("/api/v1/users/me/accept-terms")
    assert accepted.status_code == 200 and accepted.json()["terms_accepted_at"]
    # Accepting again changes nothing, and what was refused now goes through.
    again = phone.post("/api/v1/users/me/accept-terms")
    assert again.json()["terms_accepted_at"] == accepted.json()["terms_accepted_at"]
    assert phone.put("people", "me", person("New", None, is_me=True)).status_code == 200


def test_signup_checkbox_and_clerk_sign_in_record_acceptance(client, asha):
    checked = signup(client, "checked@example.com", terms_accepted=True)
    assert checked.json()["user"]["terms_accepted_at"]
    app.dependency_overrides[get_clerk_verifier] = lambda: lambda token: {"sub": "c-1"}
    app.dependency_overrides[get_clerk_user_lookup] = lambda: lambda sub: {"email": "clerk@example.com", "name": "Clerk Person", "email_verified": True}
    clerk = client.post("/api/v1/auth/clerk", json={"token": "x", "terms_accepted": True})
    assert clerk.json()["user"]["terms_accepted_at"]
    assert clerk.json()["user"]["provider"] == "clerk"
    assert clerk.json()["user"]["clerk_id"] == "c-1"


def test_blocking_an_accepted_friend_stops_requests_and_lookups(client, asha, bala):
    befriend(asha, bala)
    assert [f["user_id"] for f in asha.get("/api/v1/friends").json()] == [bala.id]
    assert asha.post("/api/v1/friends/block", {"user_id": bala.id}).json() == {"blocked": True}
    # No longer friends, and neither side can find or ask the other.
    assert asha.get("/api/v1/friends").json() == []
    assert bala.post("/api/v1/friends/requests", {"user_id": asha.id}).status_code == 404
    assert asha.patch("/api/v1/users/me", json={"username": "asha_x"}).status_code == 200
    assert bala.get("/api/v1/users/lookup", params={"q": "@asha_x"}).status_code == 404
    assert asha.get("/api/v1/users/lookup", params={"q": bala.user["email"]}).status_code == 404
    # The blocked person cannot lift the block; the blocker can, and asking works again.
    assert bala.post("/api/v1/friends/unblock", {"user_id": asha.id}).status_code == 404
    assert asha.post("/api/v1/friends/unblock", {"user_id": bala.id}).json() == {"blocked": False}
    assert bala.post("/api/v1/friends/requests", {"user_id": asha.id}).status_code == 200


def test_a_blocked_invite_cannot_be_claimed(client, asha, bala):
    befriend(asha, bala)
    invite = asha.post("/api/v1/invites", {"kind": "friend", "group_id": None}).json()
    bala.post("/api/v1/friends/block", {"user_id": asha.id})
    assert bala.post(f"/api/v1/invites/{invite['token']}/claim", {"guest_id": None}).status_code == 409


def admin_headers(monkeypatch):
    monkeypatch.setattr("app.routers.admin.get_settings", lambda: SimpleNamespace(admin_token="test-owner-token"))
    return {"X-Admin-Token": "test-owner-token"}


def test_reports_reach_the_owner_who_can_block(client, asha, bala, monkeypatch):
    sent = asha.post("/api/v1/users/me/reports", {"target_user_id": bala.id, "kind": "user", "reference_id": None, "details": "Spam messages"})
    assert sent.status_code == 201
    # Without the owner's token the queue does not exist.
    assert client.get("/api/v1/admin/reports").status_code == 404
    headers = admin_headers(monkeypatch)
    listed = client.get("/api/v1/admin/reports", headers=headers).json()
    assert [r["id"] for r in listed] == [sent.json()["id"]]
    resolved = client.post(f"/api/v1/admin/reports/{sent.json()['id']}/resolve", json={"action": "blocked"}, headers=headers)
    assert resolved.json()["status"] == "blocked"
    assert bala.post("/api/v1/friends/requests", {"user_id": asha.id}).status_code == 404
    assert client.post(f"/api/v1/admin/reports/{sent.json()['id']}/resolve", json={"action": "dismissed"}, headers=headers).status_code == 409


def test_deletion_requests_are_fulfilled_by_the_owner_not_by_typing(client, asha, chitra, monkeypatch):
    assert client.post("/api/v1/account-deletion-requests", json={"email": chitra.user["email"], "username": "chitra_x", "reason": "closing"}).status_code == 202
    assert asha.patch("/api/v1/users/me", json={"username": "asha_x"}).status_code == 200
    assert client.post("/api/v1/account-deletion-requests", json={"email": asha.user["email"], "username": "asha_x"}).status_code == 202
    headers = admin_headers(monkeypatch)
    pending = client.get("/api/v1/admin/deletion-requests", headers=headers).json()
    assert len(pending) == 2
    chitra_req, asha_req = pending
    # A username that does not match stops the fulfilment.
    assert client.post(f"/api/v1/admin/deletion-requests/{chitra_req['id']}/fulfill", headers=headers).status_code == 409
    chitra.patch("/api/v1/users/me", json={"username": "chitra_x"})
    done = client.post(f"/api/v1/admin/deletion-requests/{chitra_req['id']}/fulfill", headers=headers)
    assert done.json()["status"] == "fulfilled" and done.json()["fulfilled_at"]
    assert client.post("/api/v1/auth/login", json={"email": chitra.user["email"], "password": "correct horse"}).status_code == 401
    assert client.post(f"/api/v1/admin/deletion-requests/{chitra_req['id']}/fulfill", headers=headers).status_code == 409
    # Rejecting leaves the account alone.
    rejected = client.post(f"/api/v1/admin/deletion-requests/{asha_req['id']}/reject", headers=headers)
    assert rejected.json()["status"] == "rejected"
    assert client.post("/api/v1/auth/login", json={"email": asha.user["email"], "password": "correct horse"}).status_code == 200


def test_deletion_requests_are_rate_limited_per_address(client):
    for _ in range(3):
        assert client.post("/api/v1/account-deletion-requests", json={"email": "someone@example.com"}).status_code == 202
    assert client.post("/api/v1/account-deletion-requests", json={"email": "someone@example.com"}).status_code == 429


def test_deletion_requests_global_hourly_cap_and_security_headers(client, asha, monkeypatch):
    monkeypatch.setattr("app.routers.users.get_settings", lambda: SimpleNamespace(deletion_requests_per_hour=10, deletion_requests_global_per_hour=2))
    assert client.post("/api/v1/account-deletion-requests", json={"email": "one@example.com"}).status_code == 202
    assert client.post("/api/v1/account-deletion-requests", json={"email": "two@example.com"}).status_code == 202
    assert client.post("/api/v1/account-deletion-requests", json={"email": "three@example.com"}).status_code == 429

    health = client.get("/health")
    assert health.headers["x-content-type-options"] == "nosniff"
    assert health.headers["referrer-policy"] == "no-referrer"
    assert health.headers["x-frame-options"] == "DENY"
    export = asha.get("/api/v1/users/me/export")
    assert export.headers["cache-control"] == "no-store"
    bad_login = client.post("/api/v1/auth/login", json={"email": "nobody@example.com", "password": "wrong"})
    assert bad_login.headers["cache-control"] == "no-store"


def test_lookup_and_signup_ceilings(client, asha, monkeypatch):
    monkeypatch.setattr("app.routers.users.get_settings", lambda: SimpleNamespace(lookups_per_hour=2))
    assert asha.get("/api/v1/users/lookup", params={"q": "nobody"}).status_code == 404
    assert asha.get("/api/v1/users/lookup", params={"q": "nobody"}).status_code == 404
    assert asha.get("/api/v1/users/lookup", params={"q": "nobody"}).status_code == 429

    monkeypatch.setattr("app.routers.auth.get_settings", lambda: SimpleNamespace(signups_per_hour=2))
    # asha's own sign-up already counts once against the hour.
    assert signup(client, "second@example.com").status_code == 200
    assert signup(client, "third@example.com").status_code == 429


def test_ai_capabilities_say_whether_reading_is_on(client):
    assert client.get("/api/v1/ai/capabilities").json() == {"receipt_reading": False, "screenshot_reading": False}
