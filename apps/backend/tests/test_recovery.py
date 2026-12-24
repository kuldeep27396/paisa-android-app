"""Sign-in lock after wrong passwords, and choosing a new password from an emailed link."""
import re

from app.mail import get_mailer
from app.main import app

from .conftest import Phone


def login(client, email, password):
    return client.post("/api/v1/auth/login", json={"email": email, "password": password})


def outbox(client):
    sent = []
    app.dependency_overrides[get_mailer] = lambda: lambda to, subject, text: sent.append((to, subject, text))
    return sent


def token_in(text):
    return re.search(r"/reset-password/([\w-]+)", text).group(1)


def test_eight_wrong_passwords_lock_sign_in_even_for_the_right_one(client, asha):
    for _ in range(8):
        assert login(client, "asha@example.com", "wrong").status_code == 401
    locked = login(client, "asha@example.com", "correct horse")
    assert locked.status_code == 429
    assert "Wait 15 minutes" in locked.json()["detail"]


def test_seven_wrong_passwords_do_not_lock_and_a_good_sign_in_clears_the_count(client, asha):
    for _ in range(7):
        login(client, "asha@example.com", "wrong")
    assert login(client, "asha@example.com", "correct horse").status_code == 200
    for _ in range(7):
        login(client, "asha@example.com", "wrong")
    assert login(client, "asha@example.com", "correct horse").status_code == 200


def test_a_lock_on_one_address_does_not_touch_another(client, asha, bala):
    for _ in range(8):
        login(client, "asha@example.com", "wrong")
    assert login(client, "bala@example.com", "correct horse").status_code == 200


def test_reset_is_refused_plainly_while_email_is_not_set_up(client, asha):
    answer = client.post("/api/v1/auth/password-reset", json={"email": "asha@example.com"})
    assert answer.status_code == 400 and "not switched on" in answer.json()["detail"]


def test_reset_answers_the_same_for_a_known_and_an_unknown_address(client, asha):
    sent = outbox(client)
    assert client.post("/api/v1/auth/password-reset", json={"email": "asha@example.com"}).status_code == 204
    assert client.post("/api/v1/auth/password-reset", json={"email": "nobody@example.com"}).status_code == 204
    assert [to for to, _, _ in sent] == ["asha@example.com"]


def test_the_emailed_link_sets_a_new_password_once_and_signs_other_phones_out(client, asha):
    sent = outbox(client)
    client.post("/api/v1/auth/password-reset", json={"email": "Asha@Example.com"})
    token = token_in(sent[0][2])
    assert client.post("/api/v1/auth/password-reset/confirm", json={"token": token, "password": "brand new pass"}).status_code == 204
    assert login(client, "asha@example.com", "correct horse").status_code == 401
    assert login(client, "asha@example.com", "brand new pass").status_code == 200
    # The phone that was signed in can no longer renew.
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": asha.refresh_token}).status_code == 401
    # The link works once.
    again = client.post("/api/v1/auth/password-reset/confirm", json={"token": token, "password": "another pass 1"})
    assert again.status_code == 400 and "expired or was already used" in again.json()["detail"]


def test_a_made_up_link_and_a_short_password_are_refused(client, asha):
    sent = outbox(client)
    assert client.post("/api/v1/auth/password-reset/confirm", json={"token": "x" * 40, "password": "brand new pass"}).status_code == 400
    client.post("/api/v1/auth/password-reset", json={"email": "asha@example.com"})
    assert client.post("/api/v1/auth/password-reset/confirm", json={"token": token_in(sent[0][2]), "password": "short"}).status_code == 422
    assert login(client, "asha@example.com", "correct horse").status_code == 200


def test_only_three_reset_emails_an_hour(client, asha):
    sent = outbox(client)
    for _ in range(5):
        assert client.post("/api/v1/auth/password-reset", json={"email": "asha@example.com"}).status_code == 204
    assert len(sent) == 3


def test_a_reset_lifts_the_sign_in_lock(client, asha):
    sent = outbox(client)
    for _ in range(8):
        login(client, "asha@example.com", "wrong")
    client.post("/api/v1/auth/password-reset", json={"email": "asha@example.com"})
    client.post("/api/v1/auth/password-reset/confirm", json={"token": token_in(sent[0][2]), "password": "brand new pass"})
    assert login(client, "asha@example.com", "brand new pass").status_code == 200
