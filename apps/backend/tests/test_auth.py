from app.main import app
from app.routers.auth import get_google_verifier

from .conftest import Phone


def test_signup_gives_both_tokens_and_the_user(client):
    answer = client.post("/api/v1/auth/signup", json={"email": "Asha@Example.com", "password": "correct horse", "display_name": "Asha", "idempotency_key": "k"})
    assert answer.status_code == 200
    body = answer.json()
    assert body["access_token"] and body["refresh_token"]
    assert body["user"] == {"id": body["user"]["id"], "email": "asha@example.com", "display_name": "Asha", "username": None, "upi_vpa": None, "provider": "email", "email_verified": False, "terms_accepted_at": None, "clerk_id": None}


def test_same_email_twice_is_refused_with_a_sentence(client, asha):
    answer = client.post("/api/v1/auth/signup", json={"email": "asha@example.com", "password": "correct horse", "display_name": "Again"})
    assert answer.status_code == 409
    assert isinstance(answer.json()["detail"], str)


def test_a_short_password_is_refused_with_a_plain_sentence(client):
    answer = client.post("/api/v1/auth/signup", json={"email": "a@example.com", "password": "short", "display_name": "A"})
    assert answer.status_code == 422
    assert isinstance(answer.json()["detail"], str)


def test_login_and_wrong_password(client, asha):
    assert client.post("/api/v1/auth/login", json={"email": "asha@example.com", "password": "correct horse"}).status_code == 200
    wrong = client.post("/api/v1/auth/login", json={"email": "asha@example.com", "password": "nope nope"})
    assert wrong.status_code == 401 and wrong.json()["detail"] == "Wrong email or password."


def test_requests_without_a_token_are_401(client):
    assert client.get("/api/v1/users/me").status_code == 401
    assert client.get("/api/v1/users/me", headers={"Authorization": "Bearer nonsense"}).status_code == 401


def test_refresh_gives_new_tokens_and_the_old_refresh_token_stops_working(client, asha):
    renewed = client.post("/api/v1/auth/refresh", json={"refresh_token": asha.refresh_token})
    assert renewed.status_code == 200
    tokens = renewed.json()
    assert tokens["refresh_token"] != asha.refresh_token
    assert client.get("/api/v1/users/me", headers={"Authorization": f"Bearer {tokens['access_token']}"}).status_code == 200
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": asha.refresh_token}).status_code == 401


def test_a_refresh_token_is_not_an_access_token(client, asha):
    assert client.get("/api/v1/users/me", headers={"Authorization": f"Bearer {asha.refresh_token}"}).status_code == 401


def test_logout_ends_the_refresh_token(client, asha):
    assert client.post("/api/v1/auth/logout", json={"refresh_token": asha.refresh_token}).status_code == 204
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": asha.refresh_token}).status_code == 401


def test_wrong_password_on_reauth_is_400_not_401(client, asha):
    wrong = asha.post("/api/v1/auth/reauth", {"password": "not it at all"})
    assert wrong.status_code == 400 and isinstance(wrong.json()["detail"], str)
    right = asha.post("/api/v1/auth/reauth", {"password": "correct horse"})
    assert right.status_code == 200 and right.json()["reauth_token"]


def test_google_sign_in_creates_one_account_and_finds_it_again(client):
    app.dependency_overrides[get_google_verifier] = lambda: lambda token: {"sub": "google-123", "email": "dev@example.com", "name": "Dev", "email_verified": True}
    first = client.post("/api/v1/auth/google", json={"id_token": "x"}).json()
    second = client.post("/api/v1/auth/google", json={"id_token": "x"}).json()
    assert first["user"]["provider"] == "google"
    assert first["user"]["id"] == second["user"]["id"]


def test_google_sign_in_refuses_a_token_google_does_not_confirm(client):
    def refuse(token):
        raise ValueError("bad token")

    app.dependency_overrides[get_google_verifier] = lambda: refuse
    assert client.post("/api/v1/auth/google", json={"id_token": "x"}).status_code == 401


def test_google_sign_in_is_off_until_a_client_id_is_set(client):
    assert client.post("/api/v1/auth/google", json={"id_token": "x"}).status_code == 401


def test_two_phones_are_two_accounts(client):
    a, b = Phone(client, "a@example.com", "A"), Phone(client, "b@example.com", "B")
    assert a.get("/api/v1/users/me").json()["display_name"] == "A"
    assert b.get("/api/v1/users/me").json()["display_name"] == "B"
