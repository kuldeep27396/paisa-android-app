"""Tasks 8 & 9: Idempotency payload hashing, unchanged PUT skip, UTC timestamp normalization, and record revisions."""
from tests.conftest import befriend, expense, group, person


def test_idempotency_key_conflict_on_different_payload(asha, bala, chitra):
    first = asha.post("/api/v1/friends/requests", {"user_id": bala.id}, key="same-key")
    assert first.status_code == 200
    replay = asha.post("/api/v1/friends/requests", {"user_id": bala.id}, key="same-key")
    assert replay.status_code == 200 and replay.json() == first.json()
    conflict = asha.post("/api/v1/friends/requests", {"user_id": chitra.id}, key="same-key")
    assert conflict.status_code == 409


def test_unchanged_sync_put_skips_new_seq_and_revision(asha):
    me = asha.me_person()
    first = asha.push("expenses", "e-idem", expense(None, me, {me: 120000}, amount=120000))
    assert first["revision"] == 1
    cursor_before = asha.get("/api/v1/sync/pull").json()["cursor"]

    again = asha.push("expenses", "e-idem", expense(None, me, {me: 120000}, amount=120000, updated_at="2026-12-21T10:00:00+05:30"))
    assert again["revision"] == 1
    assert again.get("unchanged") is True
    cursor_after = asha.get("/api/v1/sync/pull").json()["cursor"]
    assert cursor_after == cursor_before


def test_revisions_utc_normalization_and_stale_expected_revision(asha, bala):
    befriend(asha, bala)
    me = asha.me_person()
    asha.push("people", "p-bala", person("Bala", linked=bala.id))
    g1 = asha.push("groups", "g-rev", group([me, "p-bala"], name="Trip"))
    assert g1["revision"] == 1

    # Timezone-aware older instant (+05:30 is 03:30Z < 09:00Z) is recognized as stale and keeps server copy without bumping revision.
    stale_tz = asha.push("groups", "g-rev", group([me, "p-bala"], name="Old Name", updated_at="2026-12-20T09:00:00+05:30"))
    assert stale_tz.get("kept") == "server"
    assert stale_tz["revision"] == 1

    # Malformed timestamp is rejected cleanly.
    bad_ts = asha.put("groups", "g-rev", group([me, "p-bala"], name="Bad TS", updated_at="not-a-timestamp"))
    assert bad_ts.status_code == 422

    # Valid edit with matching expected_revision bumps revision 1 -> 2.
    ok_edit = asha.push("groups", "g-rev", group([me, "p-bala"], name="Trip 2", updated_at="2026-12-21T10:00:00.000Z", expected_revision=1))
    assert ok_edit["revision"] == 2

    # Second concurrent phone still holding expected_revision=1 receives 409 conflict.
    conflict = asha.put("groups", "g-rev", group([me, "p-bala"], name="Trip Clobber", updated_at="2026-12-22T10:00:00.000Z", expected_revision=1))
    assert conflict.status_code == 409

    # Pulled records carry server revisions.
    pulled = bala.pull(fresh=True)
    pulled_group = next(g for g in pulled["groups"] if g["id"] == "g-rev")
    assert pulled_group["revision"] == 2
    assert pulled_group["name"] == "Trip 2"
