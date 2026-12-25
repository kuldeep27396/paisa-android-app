"""Clerk sign-in exchange: token verified by Clerk's keys, account found or made here. Dormant until the JWKS URL is set."""
from types import SimpleNamespace

import pytest

from app.main import app
from app.routers.auth import _verify_with_clerk, get_clerk_user_lookup, get_clerk_verifier


def stub_clerk(profile, subs=None):
    subs = subs or {"good": "user_clerk1"}

    def verify(token):
        if token not in subs:
            raise ValueError("bad token")
        return {"sub": subs[token]}

    app.dependency_overrides[get_clerk_verifier] = lambda: verify
    app.dependency_overrides[get_clerk_user_lookup] = lambda: (lambda sub: dict(profile))


def exchange(client, token="good", **extra):
    return client.post("/api/v1/auth/clerk", json={"token": token, **extra})


def test_exchange_creates_the_account_and_a_normal_session(client):
    stub_clerk({"email": "clerk@example.com", "name": "Clerk Person", "email_verified": True})
    answer = exchange(client)
    assert answer.status_code == 200, answer.text
    user = answer.json()["user"]
    assert (user["provider"], user["clerk_id"], user["email"], user["display_name"]) == ("clerk", "user_clerk1", "clerk@example.com", "Clerk Person")
    assert user["terms_accepted_at"] is None
    me = client.get("/api/v1/users/me", headers={"Authorization": f"Bearer {answer.json()['access_token']}"})
    assert me.json()["id"] == user["id"]
    # The same Clerk account signs in again instead of making a second account.
    assert exchange(client).json()["user"]["id"] == user["id"]


def test_exchange_links_a_verified_email_to_the_existing_account(client, asha):
    stub_clerk({"email": asha.user["email"], "name": "Asha", "email_verified": True})
    assert exchange(client).json()["user"]["id"] == asha.id


def test_exchange_refuses_to_link_an_unverified_email(client, asha):
    stub_clerk({"email": asha.user["email"], "name": "Asha", "email_verified": False})
    assert exchange(client).status_code == 401


def test_exchange_terms_checkbox_and_bad_token(client):
    stub_clerk({"email": "new@example.com", "name": "New", "email_verified": True})
    assert exchange(client, terms_accepted=True).json()["user"]["terms_accepted_at"]
    assert exchange(client, token="bad").status_code == 401


def test_clerk_reauth_for_deletion_checks_the_same_clerk_account(client):
    stub_clerk({"email": "c@example.com", "name": "C", "email_verified": True}, subs={"good": "user_clerk1", "other": "user_other"})
    session = exchange(client).json()
    headers = {"Authorization": f"Bearer {session['access_token']}"}
    assert client.post("/api/v1/auth/reauth", json={"clerk_token": "good"}, headers=headers).status_code == 200
    assert client.post("/api/v1/auth/reauth", json={"clerk_token": "other"}, headers=headers).status_code == 400


def test_clerk_is_off_until_a_jwks_url_is_set(monkeypatch):
    monkeypatch.setattr("app.routers.auth.get_settings", lambda: SimpleNamespace(clerk_jwks_url=""))
    with pytest.raises(ValueError):
        _verify_with_clerk("anything")


def test_clerk_azp_allowlist_is_enforced_when_configured(monkeypatch):
    import app.routers.auth as auth_mod

    class FakeJWKClient:
        def get_signing_key_from_jwt(self, _token):
            return SimpleNamespace(key="fake-key")

    claims_box = {"iss": "https://example.clerk.accounts.dev", "sub": "user_1", "azp": "https://paisa-pals.vercel.app"}
    monkeypatch.setitem(auth_mod._jwks_clients, "https://example.clerk.accounts.dev/.well-known/jwks.json", FakeJWKClient())
    monkeypatch.setattr(auth_mod.jwt, "decode", lambda *args, **kwargs: dict(claims_box))
    monkeypatch.setattr(
        auth_mod,
        "get_settings",
        lambda: SimpleNamespace(
            clerk_jwks_url="https://example.clerk.accounts.dev/.well-known/jwks.json",
            clerk_azp_allowlist={"https://paisa-pals.vercel.app"},
        ),
    )

    assert _verify_with_clerk("tok")["sub"] == "user_1"
    claims_box["azp"] = "https://evil.example"
    with pytest.raises(ValueError, match="unexpected client"):
        _verify_with_clerk("tok")
    claims_box.pop("azp")
    with pytest.raises(ValueError, match="unexpected client"):
        _verify_with_clerk("tok")
    monkeypatch.setattr(
        auth_mod,
        "get_settings",
        lambda: SimpleNamespace(
            clerk_jwks_url="https://example.clerk.accounts.dev/.well-known/jwks.json",
            clerk_azp_allowlist=set(),
        ),
    )
    assert _verify_with_clerk("tok")["sub"] == "user_1"


def test_later_verification_refreshes_the_same_email(client):
    profile = {"email": "person@example.com", "email_verified": False}
    stub_clerk(profile)
    first = exchange(client).json()["user"]
    assert not first["email_verified"]
    profile["email_verified"] = True
    later = exchange(client).json()["user"]
    assert later["id"] == first["id"]
    assert later["email_verified"]


def test_verification_refresh_ignores_changed_email_and_lookup_failure(client):
    profile = {"email": "orig@example.com", "email_verified": False}
    stub_clerk(profile)
    first = exchange(client).json()["user"]
    assert not first["email_verified"]

    # Changed email does not falsely verify the original address.
    profile["email"] = "other@example.com"
    profile["email_verified"] = True
    changed = exchange(client).json()["user"]
    assert changed["id"] == first["id"]
    assert not changed["email_verified"]

    # Lookup failure does not break sign-in.
    def fail_lookup(sub):
        raise RuntimeError("boom")

    app.dependency_overrides[get_clerk_user_lookup] = lambda: fail_lookup
    still_ok = exchange(client)
    assert still_ok.status_code == 200
    assert not still_ok.json()["user"]["email_verified"]


def test_verified_returning_user_skips_profile_lookup(client):
    calls = 0

    def counting_lookup(sub):
        nonlocal calls
        calls += 1
        return {"email": "fast@example.com", "name": "Fast", "email_verified": True}

    app.dependency_overrides[get_clerk_verifier] = lambda: lambda token: {"sub": "user_fast"}
    app.dependency_overrides[get_clerk_user_lookup] = lambda: counting_lookup
    first = exchange(client)
    assert first.status_code == 200 and first.json()["user"]["email_verified"]
    assert calls == 1
    second = exchange(client)
    assert second.status_code == 200 and second.json()["user"]["email_verified"]
    assert calls == 1
