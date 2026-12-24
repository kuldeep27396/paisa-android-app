from app.config import get_settings

from .conftest import befriend, expense, group, person


def by_id(rows):
    return {row["id"]: row for row in rows}


def shared_flat(asha, bala):
    """Asha makes a flat with Bala (a friend with an account) and Ravi (a guest), and one dinner she paid for."""
    befriend(asha, bala)
    asha.me_person("a-me")
    asha.push("people", "a-bala", person("Bala", linked=bala.id))
    asha.push("people", "a-ravi", person("Ravi"))
    asha.push("groups", "flat", group(["a-me", "a-bala", "a-ravi"]))
    asha.push("expenses", "dinner", expense("flat", "a-me", {"a-me": 40000, "a-bala": 40000, "a-ravi": 40000}))


def test_a_personal_expense_comes_back_to_its_owner_only(asha, bala):
    asha.me_person("a-me")
    asha.push("expenses", "tea", expense(None, "a-me", {"a-me": 8000}, amount=8000, title="Tea"))
    page = asha.pull()
    assert [e["id"] for e in page["expenses"]] == ["tea"]
    assert page["expenses"][0]["group_id"] is None and page["expenses"][0]["payer_id"] == "a-me"
    assert [p for p in page["people"] if p["is_me"]][0]["id"] == "a-me"
    assert bala.pull()["expenses"] == []


def test_a_second_pull_brings_only_what_changed(asha):
    asha.me_person("a-me")
    asha.push("expenses", "tea", expense(None, "a-me", {"a-me": 8000}, amount=8000))
    asha.pull()
    assert asha.pull() == {"people": [], "groups": [], "expenses": [], "settlements": []}
    asha.push("expenses", "tea", expense(None, "a-me", {"a-me": 9000}, amount=9000, updated_at="2026-12-21T10:00:00.000Z"))
    assert [e["amount_minor"] for e in asha.pull()["expenses"]] == [9000]


def test_shares_must_add_up_to_the_amount(asha):
    asha.me_person("a-me")
    answer = asha.put("expenses", "bad", expense(None, "a-me", {"a-me": 7000}, amount=8000))
    assert answer.status_code == 422 and answer.json()["detail"] == "The shares do not add up to the amount."


def test_amounts_are_whole_paise_above_zero(asha):
    asha.me_person("a-me")
    for amount in (80.5, 0, -100, "8000", True):
        assert asha.put("expenses", "bad", expense(None, "a-me", {"a-me": 8000}, amount=amount)).status_code == 422
    assert asha.pull()["expenses"] == []


def test_a_record_naming_someone_unknown_is_refused(asha):
    asha.me_person("a-me")
    assert asha.put("expenses", "x", expense(None, "nobody", {"a-me": 8000}, amount=8000)).status_code == 422


def test_a_friend_receives_a_shared_group_in_their_own_ids(asha, bala):
    shared_flat(asha, bala)
    page = bala.pull()
    people = by_id(page["people"])
    me = [p for p in page["people"] if p["is_me"]]
    assert len(me) == 1
    asha_there = [p for p in page["people"] if p["linked_user_id"] == asha.id]
    guests = [p for p in page["people"] if p["is_guest"]]
    assert len(asha_there) == 1 and asha_there[0]["display_name"] == "Asha"
    assert [g["display_name"] for g in guests] == ["Ravi"]
    flat = page["groups"][0]
    assert sorted(flat["member_ids"]) == sorted([me[0]["id"], asha_there[0]["id"], guests[0]["id"]])
    dinner = page["expenses"][0]
    assert dinner["payer_id"] == asha_there[0]["id"]
    assert {s["member_id"]: s["owed_minor"] for s in dinner["shares"]} == {me[0]["id"]: 40000, asha_there[0]["id"]: 40000, guests[0]["id"]: 40000}
    # None of Asha's own ids leak into Bala's page.
    assert not {"a-me", "a-bala", "a-ravi"} & set(people)


def test_what_a_friend_adds_comes_back_in_my_ids(asha, bala):
    shared_flat(asha, bala)
    asha.pull()
    page = bala.pull()
    b_me = [p for p in page["people"] if p["is_me"]][0]["id"]
    b_asha = [p for p in page["people"] if p["linked_user_id"] == asha.id][0]["id"]
    bala.push("expenses", "cab", expense("flat", b_me, {b_me: 15000, b_asha: 15000}, amount=30000, title="Cab"))
    cab = asha.pull()["expenses"]
    assert [e["id"] for e in cab] == ["cab"]
    assert cab[0]["payer_id"] == "a-bala"
    assert {s["member_id"] for s in cab[0]["shares"]} == {"a-me", "a-bala"}


def test_a_link_to_someone_who_is_not_a_friend_is_dropped(asha, chitra):
    asha.me_person("a-me")
    asha.push("people", "a-chitra", person("Chitra", linked=chitra.id))
    asha.push("groups", "trip", group(["a-me", "a-chitra"], name="Trip"))
    there = by_id(asha.pull()["people"])["a-chitra"]
    assert there["linked_user_id"] is None and there["is_guest"] is True
    assert chitra.pull()["groups"] == []


def test_someone_outside_a_group_cannot_read_or_write_it(asha, bala, chitra):
    shared_flat(asha, bala)
    chitra.me_person("c-me")
    assert chitra.pull()["expenses"] == []
    assert chitra.put("expenses", "sneak", expense("flat", "c-me", {"c-me": 100}, amount=100)).status_code == 422
    assert chitra.put("expenses", "dinner", expense(None, "c-me", {"c-me": 100}, amount=100)).status_code == 404
    assert chitra.put("groups", "flat", group(["c-me"])).status_code == 404
    assert by_id(asha.pull()["expenses"])["dinner"]["amount_minor"] == 120000


def test_the_newer_version_of_a_record_is_kept(asha):
    asha.me_person("a-me")
    asha.push("expenses", "tea", expense(None, "a-me", {"a-me": 9000}, amount=9000, updated_at="2026-12-22T10:00:00.000Z"))
    asha.pull()
    asha.push("expenses", "tea", expense(None, "a-me", {"a-me": 8000}, amount=8000, updated_at="2026-12-21T10:00:00.000Z"))
    # The phone that sent the older version is handed the kept one.
    assert [e["amount_minor"] for e in asha.pull()["expenses"]] == [9000]


def test_a_deleted_expense_is_pulled_as_deleted(asha, bala):
    shared_flat(asha, bala)
    bala.pull()
    asha.push("expenses", "dinner", {**expense("flat", "a-me", {"a-me": 120000}), "deleted": True, "updated_at": "2026-12-23T10:00:00.000Z"})
    assert [(e["id"], e["deleted"]) for e in bala.pull()["expenses"]] == [("dinner", True)]


def test_someone_taken_out_of_a_group_is_told_it_is_gone(asha, bala):
    shared_flat(asha, bala)
    bala.pull()
    asha.push("groups", "flat", group(["a-me", "a-ravi"], updated_at="2026-12-23T10:00:00.000Z"))
    page = bala.pull()
    assert [(g["id"], g["deleted"]) for g in page["groups"]] == [("flat", True)]
    assert page["expenses"] == []


def test_a_payment_is_only_confirmed_by_the_person_who_received_it(asha, bala):
    shared_flat(asha, bala)
    page = bala.pull()
    b_me = [p for p in page["people"] if p["is_me"]][0]["id"]
    b_asha = [p for p in page["people"] if p["linked_user_id"] == asha.id][0]["id"]
    paid = {"group_id": "flat", "from_id": b_me, "to_id": b_asha, "amount_minor": 40000, "currency": "INR", "status": "PENDING_CONFIRMATION", "utr": "123456789012", "date": "2026-12-21", "note": None, "updated_at": "2026-12-21T10:00:00.000Z"}
    bala.push("settlements", "pay1", paid)
    waiting = asha.get("/api/v1/settlements/incoming").json()
    assert waiting == [{"id": "pay1", "group_id": "flat", "from_user_id": bala.id, "amount_minor": 40000, "date": "2026-12-21", "utr": "123456789012"}]
    # The payer cannot mark their own payment as received.
    bala.push("settlements", "pay1", {**paid, "status": "CONFIRMED", "updated_at": "2026-12-21T11:00:00.000Z"})
    mine = by_id(asha.pull()["settlements"])["pay1"]
    assert mine["status"] == "PENDING_CONFIRMATION" and mine["from_id"] == "a-bala" and mine["to_id"] == "a-me"
    asha.push("settlements", "pay1", {**mine, "status": "CONFIRMED", "updated_at": "2026-12-21T12:00:00.000Z"})
    assert by_id(bala.pull(fresh=True)["settlements"])["pay1"]["status"] == "CONFIRMED"
    assert asha.get("/api/v1/settlements/incoming").json() == []


def test_a_long_history_arrives_in_pages_without_losing_anything(asha):
    get_settings().sync_page_size = 3
    try:
        asha.me_person("a-me")
        for n in range(10):
            asha.push("expenses", f"e{n}", expense(None, "a-me", {"a-me": 100 + n}, amount=100 + n))
        first = asha.get("/api/v1/sync/pull").json()
        assert first["has_more"] is True
        assert sorted(e["id"] for e in asha.pull(fresh=True)["expenses"]) == sorted(f"e{n}" for n in range(10))
    finally:
        get_settings().sync_page_size = 200


def test_a_new_phone_gets_everything_with_no_cursor(asha, bala):
    shared_flat(asha, bala)
    asha.pull()
    again = asha.pull(fresh=True)
    assert set(by_id(again["people"])) == {"a-me", "a-bala", "a-ravi"}
    assert [g["id"] for g in again["groups"]] == ["flat"] and [e["id"] for e in again["expenses"]] == ["dinner"]
    assert by_id(again["people"])["a-bala"]["linked_user_id"] == bala.id


def test_bill_lines_and_trip_dates_survive_the_round_trip(asha):
    asha.me_person("a-me")
    asha.push("people", "a-ravi", person("Ravi"))
    asha.push("groups", "goa", group(["a-me", "a-ravi"], name="Goa", trip_start_date="2026-11-27", trip_end_date="2026-11-30"))
    items = [{"name": "Paneer", "amount_minor": 30000, "member_ids": ["a-me"]}, {"name": "Naan", "amount_minor": 10000, "member_ids": ["a-me", "a-ravi"]}]
    asha.push("expenses", "lunch", expense("goa", "a-me", {"a-me": 35000, "a-ravi": 5000}, amount=40000, split_method="exact", items=items, source="receipt"))
    page = asha.pull()
    assert (page["groups"][0]["trip_start_date"], page["groups"][0]["trip_end_date"]) == ("2026-11-27", "2026-11-30")
    assert page["expenses"][0]["items"] == items and page["expenses"][0]["source"] == "receipt" and page["expenses"][0]["category"] == "Food & Drink"
