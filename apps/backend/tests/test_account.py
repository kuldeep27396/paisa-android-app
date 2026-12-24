from app.ai import get_reader, to_minor
from app.db import SessionLocal
from app.main import app
from app.models import DeletionRequest, Expense, Person

from .conftest import befriend, expense, group, person

JPEG = {"image": ("bill.jpg", b"\xff\xd8\xff fake", "image/jpeg")}


def patch(phone, body):
    return phone.client.patch("/api/v1/users/me", json=body, headers=phone.headers)


def test_profile_changes_and_username_rules(asha, bala):
    assert patch(asha, {"username": "Asha_01", "upi_vpa": "asha@okbank", "display_name": "Asha K"}).json()["username"] == "asha_01"
    assert patch(bala, {"username": "asha_01"}).status_code == 409
    assert patch(bala, {"username": "no"}).status_code == 422
    assert patch(bala, {"username": "has space"}).status_code == 422
    assert patch(bala, {"upi_vpa": "not a upi id"}).status_code == 422
    me = asha.get("/api/v1/users/me").json()
    assert (me["display_name"], me["upi_vpa"]) == ("Asha K", "asha@okbank")
    assert patch(asha, {"upi_vpa": None}).json()["upi_vpa"] is None
    assert asha.get("/api/v1/users/me").json()["username"] == "asha_01"  # fields not sent are left alone


def test_export_is_a_csv_of_my_records(asha):
    asha.me_person("a-me")
    asha.push("expenses", "tea", expense(None, "a-me", {"a-me": 8000}, amount=8000, title="Tea"))
    answer = asha.get("/api/v1/users/me/export")
    assert answer.status_code == 200 and answer.headers["content-type"].startswith("text/csv")
    lines = answer.text.strip().splitlines()
    assert lines[0].startswith("type,date,title")
    assert "expense,2026-12-20,Tea,Personal,Food & Drink,8000,INR,Me,,8000" in lines[1]


def test_deleting_an_account_needs_fresh_proof(asha):
    assert asha.client.delete("/api/v1/users/me", headers=asha.headers).status_code == 400
    assert asha.client.delete("/api/v1/users/me", headers={**asha.headers, "X-Reauth-Token": "nonsense"}).status_code == 400
    assert asha.get("/api/v1/users/me").status_code == 200


def test_deleting_an_account_removes_personal_data_and_keeps_shared_records(client, asha, bala):
    befriend(asha, bala)
    asha.me_person("a-me")
    asha.push("people", "a-bala", person("Bala", linked=bala.id))
    asha.push("groups", "flat", group(["a-me", "a-bala"]))
    asha.push("groups", "solo-trip", group(["a-me"], name="Mine"))
    asha.push("expenses", "dinner", expense("flat", "a-me", {"a-me": 60000, "a-bala": 60000}))
    asha.push("expenses", "tea", expense(None, "a-me", {"a-me": 8000}, amount=8000))
    asha.push("expenses", "mine", expense("solo-trip", "a-me", {"a-me": 500}, amount=500))
    bala.pull()
    token = asha.post("/api/v1/auth/reauth", {"password": "correct horse"}).json()["reauth_token"]
    assert asha.client.delete("/api/v1/users/me", headers={**asha.headers, "X-Reauth-Token": token}).status_code == 204
    assert asha.get("/api/v1/users/me").status_code == 401
    assert client.post("/api/v1/auth/login", json={"email": "asha@example.com", "password": "correct horse"}).status_code == 401
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": asha.refresh_token}).status_code == 401
    with SessionLocal() as db:
        assert sorted(e.id for e in db.query(Expense)) == ["dinner"]
        assert db.query(Person).filter(Person.owner_id == asha.id).count() == 0
    assert bala.get("/api/v1/friends").json() == []
    page = bala.pull(fresh=True)
    assert [e["id"] for e in page["expenses"]] == ["dinner"]
    gone = [p for p in page["people"] if not p["is_me"]]
    assert [(p["display_name"], p["linked_user_id"], p["upi_vpa"]) for p in gone] == [("Deleted user", None, None)]


def test_a_deletion_request_from_the_website_is_recorded(client):
    answer = client.post("/api/v1/account-deletion-requests", json={"email": "Gone@Example.com", "username": "gone", "reason": "No longer needed"})
    assert answer.status_code == 202
    with SessionLocal() as db:
        assert [(r.email, r.username) for r in db.query(DeletionRequest)] == [("gone@example.com", "gone")]


def test_the_card_list_needs_no_sign_in(client):
    cards = client.get("/api/v1/card-offers").json()
    assert len(cards) >= 5
    assert set(cards[0]) == {"id", "bank", "name", "base_percent", "percents", "where"}


def test_reading_a_bill_is_off_until_a_local_model_is_set_up(asha):
    answer = asha.client.post("/api/v1/ai/parse-receipt", files=JPEG, data={"group_id": "flat"}, headers=asha.headers)
    assert answer.status_code == 503 and isinstance(answer.json()["detail"], str)


def test_a_bill_becomes_a_draft_in_whole_paise(client, asha):
    said = '{"title": "Truffles", "total": "1,860.50", "date": "2026-12-20", "category": "Food & Drink", "line_items": [{"name": "Burger", "amount": 450}, {"name": "", "amount": 10}, {"name": "Tax", "amount": "free"}, {"name": "Shake", "amount": 199.99}]}'
    app.dependency_overrides[get_reader] = lambda: lambda prompt, image: f"Here you go: {said}"
    draft = asha.client.post("/api/v1/ai/parse-receipt", files=JPEG, data={"group_id": "flat"}, headers=asha.headers).json()
    assert draft == {
        "title": "Truffles", "amount_minor": 186050, "currency": "INR", "payer": None, "split_method": "equal", "participants": [], "group_id": "flat",
        "date": "2026-12-20", "category": "Food & Drink", "line_items": [{"name": "Burger", "amount_minor": 45000}, {"name": "Shake", "amount_minor": 19999}],
    }
    assert client.post("/api/v1/ai/parse-receipt", files=JPEG).status_code == 401


def test_a_model_that_talks_nonsense_gives_an_empty_draft_not_an_error(asha):
    app.dependency_overrides[get_reader] = lambda: lambda prompt, image: "I cannot read this."
    draft = asha.client.post("/api/v1/ai/parse-receipt", files=JPEG, headers=asha.headers).json()
    assert draft["amount_minor"] is None and draft["title"] is None and draft["line_items"] == [] and draft["date"] is None


def test_a_payment_screenshot_gives_an_amount_and_a_12_digit_reference(asha):
    app.dependency_overrides[get_reader] = lambda: lambda prompt, image: '{"amount": 400, "utr": "UTR 1234 5678 9012"}'
    assert asha.client.post("/api/v1/ai/parse-upi-screenshot", files=JPEG, headers=asha.headers).json() == {"amount_minor": 40000, "utr": "123456789012"}
    app.dependency_overrides[get_reader] = lambda: lambda prompt, image: '{"amount": null, "utr": "12345"}'
    assert asha.client.post("/api/v1/ai/parse-upi-screenshot", files=JPEG, headers=asha.headers).json() == {"amount_minor": None, "utr": None}


def test_rupees_become_whole_paise():
    assert to_minor(1200) == 120000 and to_minor("₹1,200.50") == 120050 and to_minor(0.1 + 0.2) == 30
    for bad in (None, True, "", "abc", -5, 0, float("nan"), "1.2.3"):
        assert to_minor(bad) is None
