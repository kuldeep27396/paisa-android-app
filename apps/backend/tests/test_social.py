from datetime import datetime, timedelta, timezone

from app.db import SessionLocal
from app.models import Invite

from .conftest import befriend, expense, group, person


def test_lookup_is_exact_and_never_shows_a_upi_id(asha, bala):
    bala.client.patch("/api/v1/users/me", json={"username": "bala_k", "upi_vpa": "bala@okbank"}, headers=bala.headers)
    for query in ("@bala_k", "bala_k", "BALA@example.com"):
        found = asha.get("/api/v1/users/lookup", params={"q": query})
        assert found.status_code == 200
        assert found.json() == {"user_id": bala.id, "display_name": "Bala", "username": "bala_k"}
    for query in ("bala", "@bal", "bala@example", "Bala"):
        assert asha.get("/api/v1/users/lookup", params={"q": query}).status_code == 404
    assert asha.get("/api/v1/users/lookup", params={"q": "asha@example.com"}).status_code == 404  # not yourself


def test_a_request_shows_no_upi_id_until_it_is_accepted(asha, bala):
    asha.client.patch("/api/v1/users/me", json={"upi_vpa": "asha@okbank"}, headers=asha.headers)
    sent = asha.post("/api/v1/friends/requests", {"user_id": bala.id}).json()
    assert "upi_vpa" not in sent["user"]
    incoming = bala.get("/api/v1/friends/requests").json()
    assert incoming[0]["direction"] == "incoming" and "upi_vpa" not in incoming[0]["user"]
    assert asha.get("/api/v1/friends/requests").json()[0]["direction"] == "outgoing"
    assert bala.get("/api/v1/friends").json() == []
    accepted = bala.post(f"/api/v1/friends/requests/{sent['id']}/accept").json()
    assert accepted["friend"] == {"user_id": asha.id, "display_name": "Asha", "username": None, "upi_vpa": "asha@okbank"}
    assert [f["user_id"] for f in asha.get("/api/v1/friends").json()] == [bala.id]


def test_only_the_person_asked_can_answer(asha, bala, chitra):
    sent = asha.post("/api/v1/friends/requests", {"user_id": bala.id}).json()
    assert asha.post(f"/api/v1/friends/requests/{sent['id']}/accept").status_code == 404
    assert chitra.post(f"/api/v1/friends/requests/{sent['id']}/accept").status_code == 404
    assert bala.get("/api/v1/friends").json() == []


def test_the_same_request_sent_twice_is_one_request(asha, bala):
    first = asha.post("/api/v1/friends/requests", {"user_id": bala.id}, key="same-key").json()
    second = asha.post("/api/v1/friends/requests", {"user_id": bala.id}, key="same-key").json()
    assert first == second and len(bala.get("/api/v1/friends/requests").json()) == 1


def test_decline_cancel_and_block(asha, bala):
    sent = asha.post("/api/v1/friends/requests", {"user_id": bala.id}).json()
    assert bala.post(f"/api/v1/friends/requests/{sent['id']}/decline").json() == {"friend": None}
    again = asha.post("/api/v1/friends/requests", {"user_id": bala.id}).json()
    assert asha.client.delete(f"/api/v1/friends/requests/{again['id']}", headers=asha.headers).status_code == 204
    assert bala.get("/api/v1/friends/requests").json() == []
    third = asha.post("/api/v1/friends/requests", {"user_id": bala.id}).json()
    assert bala.post(f"/api/v1/friends/requests/{third['id']}/block").json() == {"friend": None}
    assert asha.post("/api/v1/friends/requests", {"user_id": bala.id}).status_code == 404
    assert asha.get("/api/v1/users/lookup", params={"q": "bala@example.com"}).status_code == 404
    assert asha.get("/api/v1/friends").json() == []


def test_a_friend_invite_makes_two_friends(client, asha, bala):
    invite = asha.post("/api/v1/invites", {"kind": "friend", "group_id": None}).json()
    seen = client.get(f"/api/v1/invites/{invite['token']}")  # no sign-in: the website shows it
    assert seen.status_code == 200
    assert seen.json()["inviter_name"] == "Asha" and seen.json()["mine"] is False and seen.json()["guest_slots"] == []
    assert asha.get(f"/api/v1/invites/{invite['token']}").json()["mine"] is True
    assert asha.post(f"/api/v1/invites/{invite['token']}/claim", {"guest_id": None}).status_code == 409
    claimed = bala.post(f"/api/v1/invites/{invite['token']}/claim", {"guest_id": None}).json()
    assert claimed["friend"]["user_id"] == asha.id and claimed["group_id"] is None and claimed["claimed_guest_id"] is None
    assert [f["user_id"] for f in asha.get("/api/v1/friends").json()] == [bala.id]


def test_a_group_invite_lets_someone_take_over_a_guest(client, asha, bala):
    asha.me_person("a-me")
    asha.push("people", "a-ravi", person("Ravi"))
    asha.push("groups", "flat", group(["a-me", "a-ravi"]))
    asha.push("expenses", "dinner", expense("flat", "a-me", {"a-me": 60000, "a-ravi": 60000}))
    asha.pull()
    invite = asha.post("/api/v1/invites", {"kind": "group", "group_id": "flat"}).json()
    seen = client.get(f"/api/v1/invites/{invite['token']}").json()
    assert seen["group_name"] == "Flat 4B" and seen["member_count"] == 2 and seen["guest_slots"] == [{"id": "a-ravi", "name": "Ravi"}]
    claimed = bala.post(f"/api/v1/invites/{invite['token']}/claim", {"guest_id": "a-ravi"}).json()
    assert claimed["group_id"] == "flat" and claimed["claimed_guest_id"] == "a-ravi"
    # Bala now sees the dinner, with Ravi's share as his own.
    page = bala.pull()
    me = [p for p in page["people"] if p["is_me"]]
    assert len(me) == 1
    assert {s["member_id"]: s["owed_minor"] for s in page["expenses"][0]["shares"]}[me[0]["id"]] == 60000
    assert len(page["groups"][0]["member_ids"]) == 2
    # Asha's own "Ravi" is now linked to Bala's account, under the id she already had.
    ravi = {p["id"]: p for p in asha.pull()["people"]}["a-ravi"]
    assert ravi["linked_user_id"] == bala.id and ravi["is_guest"] is False
    # The place cannot be taken twice.
    assert client.get(f"/api/v1/invites/{invite['token']}").json()["guest_slots"] == []


def test_a_group_invite_without_a_guest_adds_a_new_member(asha, bala):
    asha.me_person("a-me")
    asha.push("groups", "flat", group(["a-me"]))
    asha.push("expenses", "dinner", expense("flat", "a-me", {"a-me": 120000}))
    invite = asha.post("/api/v1/invites", {"kind": "group", "group_id": "flat"}).json()
    bala.post(f"/api/v1/invites/{invite['token']}/claim", {"guest_id": None})
    page = bala.pull()
    assert [g["id"] for g in page["groups"]] == ["flat"] and len(page["groups"][0]["member_ids"]) == 2
    assert [e["id"] for e in page["expenses"]] == ["dinner"]
    assert len(asha.pull()["groups"][0]["member_ids"]) == 2


def test_an_expired_invite_is_not_found(client, asha, bala):
    invite = asha.post("/api/v1/invites", {"kind": "friend"}).json()
    with SessionLocal() as db:
        db.get(Invite, invite["token"]).expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        db.commit()
    assert client.get(f"/api/v1/invites/{invite['token']}").status_code == 404
    assert bala.post(f"/api/v1/invites/{invite['token']}/claim", {"guest_id": None}).status_code == 404


def test_an_unknown_invite_is_not_found(client, bala):
    # The website asks about whatever token is in the link; a made-up one must answer 404, not crash.
    assert client.get("/api/v1/invites/not-a-real-token").status_code == 404
    assert bala.post("/api/v1/invites/not-a-real-token/claim", {"guest_id": None}).status_code == 404


def test_an_invite_cannot_be_made_for_someone_elses_group(asha, bala):
    asha.me_person("a-me")
    asha.push("groups", "flat", group(["a-me"]))
    assert bala.post("/api/v1/invites", {"kind": "group", "group_id": "flat"}).status_code == 422


def test_a_friends_upi_id_reaches_me_through_sync(asha, bala):
    befriend(asha, bala)
    bala.client.patch("/api/v1/users/me", json={"upi_vpa": "bala@okbank", "username": "bala_k"}, headers=bala.headers)
    asha.me_person("a-me")
    asha.push("people", "a-bala", person("Bala", linked=bala.id))
    there = {p["id"]: p for p in asha.pull()["people"]}["a-bala"]
    assert there["upi_vpa"] == "bala@okbank" and there["username"] == "bala_k"
