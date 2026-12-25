"""Amount limit parity between phone and backend, including BIGINT PostgreSQL boundaries."""
import pytest

from app.sync import MAX_AMOUNT_MINOR
from tests.conftest import befriend, expense, group, person


@pytest.mark.parametrize("amount", [2_147_483_647, 2_147_483_648, MAX_AMOUNT_MINOR])
def test_accepts_large_valid_amounts_up_to_cap(asha, bala, amount):
    befriend(asha, bala)
    me = asha.me_person()
    asha.push("people", "p-bala", person("Bala", linked=bala.id))
    asha.push("groups", "g-big", group([me, "p-bala"]))
    half = amount // 2
    other = amount - half
    asha.push("expenses", f"e-{amount}", expense("g-big", me, {me: half, "p-bala": other}, amount=amount))
    asha.push(
        "settlements",
        f"s-{amount}",
        {
            "group_id": "g-big",
            "from_id": "p-bala",
            "to_id": me,
            "amount_minor": amount,
            "currency": "INR",
            "status": "CONFIRMED",
            "utr": None,
            "date": "2026-12-20",
            "note": None,
            "updated_at": "2026-12-20T11:00:00.000Z",
        },
    )
    pulled = bala.pull(fresh=True)
    assert any(e["id"] == f"e-{amount}" and e["amount_minor"] == amount for e in pulled["expenses"])
    assert any(s["id"] == f"s-{amount}" and s["amount_minor"] == amount for s in pulled["settlements"])


@pytest.mark.parametrize("bad", [0, -1, True, False, 1.5, MAX_AMOUNT_MINOR + 1])
def test_rejects_invalid_amounts_consistently(asha, bad):
    me = asha.me_person()
    res = asha.put("expenses", "e-bad", expense(None, me, {me: bad if isinstance(bad, int) else 1}, amount=bad))
    assert res.status_code == 422
