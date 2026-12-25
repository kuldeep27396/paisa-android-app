"""Page-by-page pull safety: referenced groups accompany dependent expenses at page size 1, 2 and 200."""
import pytest

from tests.conftest import befriend, expense, group, person


@pytest.mark.parametrize("page_size", [1, 2, 200])
def test_pull_bundles_renamed_group_with_dependent_expense(asha, bala, monkeypatch, page_size):
    monkeypatch.setattr("app.sync.get_settings", lambda: type("S", (), {"sync_page_size": page_size})())
    befriend(asha, bala)
    me = asha.me_person()
    asha.push("people", "p-bala", person("Bala", linked=bala.id))
    asha.push("groups", "g-flat", group([me, "p-bala"], name="Flat 4B"))
    asha.push("expenses", "e-dinner", expense("g-flat", me, {me: 60000, "p-bala": 60000}, amount=120000))
    # Rename G after E without changing members: G now has a higher seq than E.
    asha.push("groups", "g-flat", group([me, "p-bala"], name="Flat 4B Renamed", updated_at="2026-12-21T10:00:00.000Z"))

    since = None
    seen_expenses = []
    seen_groups_with_expense = set()
    for _ in range(50):
        res = bala.get("/api/v1/sync/pull", params={"since": since} if since else None)
        assert res.status_code == 200, res.text
        body = res.json()
        page_group_ids = {g["id"] for g in body["groups"]}
        page_people_ids = {p["id"] for p in body["people"]}
        for exp in body["expenses"]:
            seen_expenses.append(exp["id"])
            assert exp["group_id"] in page_group_ids, f"page_size={page_size}: expense arrived without its group"
            seen_groups_with_expense.add(exp["group_id"])
            assert exp["payer_id"] in page_people_ids
        if body["has_more"]:
            assert body["cursor"] != since
        since = body["cursor"]
        if not body["has_more"]:
            break
    assert "e-dinner" in seen_expenses
    assert "g-flat" in seen_groups_with_expense
