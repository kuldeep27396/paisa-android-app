"""Tasks 1 & 10: Reference dinner ledger + deterministic multi-device stateful sync verification."""
import random

from tests.conftest import befriend, expense, group, person


def _net_balances(pulled: dict) -> dict[str, int]:
    net: dict[str, int] = {}
    for e in pulled["expenses"]:
        if e["deleted"]:
            continue
        assert sum(s["owed_minor"] for s in e["shares"]) == e["amount_minor"]
        net[e["payer_id"]] = net.get(e["payer_id"], 0) + e["amount_minor"]
        for s in e["shares"]:
            net[s["member_id"]] = net.get(s["member_id"], 0) - s["owed_minor"]
    for s in pulled["settlements"]:
        if s["deleted"] or s["status"] != "CONFIRMED":
            continue
        net[s["from_id"]] = net.get(s["from_id"], 0) + s["amount_minor"]
        net[s["to_id"]] = net.get(s["to_id"], 0) - s["amount_minor"]
    return net


def _person_for(pulled: dict, user_id: str | None = None, is_me: bool = False) -> str:
    for p in pulled["people"]:
        if is_me and p["is_me"]:
            return p["id"]
        if user_id and p["linked_user_id"] == user_id:
            return p["id"]
    raise AssertionError(f"Person not found (user_id={user_id}, is_me={is_me})")


def test_reference_dinner_ledger(asha, bala, chitra):
    """A pays ₹1,200 for A, B, C equally -> A +₹800, B -₹400, C -₹400.
    Pending or rejected payments change nothing; confirming B's ₹400 leaves A +₹400, C -₹400, B ₹0."""
    befriend(asha, bala)
    befriend(asha, chitra)
    befriend(bala, chitra)
    me = asha.me_person()
    asha.push("people", "p-bala", person("Bala", linked=bala.id))
    asha.push("people", "p-chitra", person("Chitra", linked=chitra.id))
    asha.push("groups", "g-dinner", group([me, "p-bala", "p-chitra"], name="Dinner"))
    asha.push("expenses", "e-dinner", expense("g-dinner", me, {me: 40000, "p-bala": 40000, "p-chitra": 40000}, amount=120000))

    b_pull = bala.pull(fresh=True)
    b_me = _person_for(b_pull, is_me=True)
    b_asha = _person_for(b_pull, user_id=asha.id)
    b_chitra = _person_for(b_pull, user_id=chitra.id)
    net = _net_balances(b_pull)
    assert (net[b_asha], net[b_me], net[b_chitra]) == (80000, -40000, -40000)
    assert sum(net.values()) == 0

    # Pending payment from B to A does not settle debt.
    bala.push("settlements", "s-pending", {
        "group_id": "g-dinner", "from_id": b_me, "to_id": b_asha, "amount_minor": 40000,
        "currency": "INR", "status": "PENDING_CONFIRMATION", "utr": "123456789012",
        "date": "2026-12-21", "note": None, "updated_at": "2026-12-21T10:00:00.000Z",
    })
    assert sum(_net_balances(asha.pull(fresh=True)).values()) == 0
    a_pull = asha.pull(fresh=True)
    a_bala = _person_for(a_pull, user_id=bala.id)
    a_me = _person_for(a_pull, is_me=True)
    a_chitra = _person_for(a_pull, user_id=chitra.id)
    assert (_net_balances(a_pull)[a_me], _net_balances(a_pull)[a_bala], _net_balances(a_pull)[a_chitra]) == (80000, -40000, -40000)

    # Rejected payment also leaves balances unchanged.
    asha.push("settlements", "s-rejected", {
        "group_id": "g-dinner", "from_id": a_chitra, "to_id": a_me, "amount_minor": 40000,
        "currency": "INR", "status": "NOT_RECEIVED", "utr": None,
        "date": "2026-12-21", "note": None, "updated_at": "2026-12-21T11:00:00.000Z",
    })
    assert _net_balances(asha.pull(fresh=True))[a_me] == 80000

    # Confirming B's ₹400 leaves A +₹400, B ₹0, C -₹400.
    asha.push("settlements", "s-pending", {
        "group_id": "g-dinner", "from_id": a_bala, "to_id": a_me, "amount_minor": 40000,
        "currency": "INR", "status": "CONFIRMED", "utr": "123456789012",
        "date": "2026-12-21", "note": None, "updated_at": "2026-12-21T12:00:00.000Z",
    })
    final_net = _net_balances(asha.pull(fresh=True))
    assert (final_net[a_me], final_net.get(a_bala, 0), final_net[a_chitra]) == (40000, 0, -40000)
    assert sum(final_net.values()) == 0


def test_deterministic_multi_device_sync_invariants(asha, bala):
    """Randomized reproducible sequence checking zero-sum net balances, replay idempotency and delete safety."""
    rng = random.Random(20261225)
    befriend(asha, bala)
    a_me = asha.me_person()
    asha.push("people", "p-bala", person("Bala", linked=bala.id))
    asha.push("groups", "g-sim", group([a_me, "p-bala"], name="Sim"))
    b_pull = bala.pull(fresh=True)
    b_me = _person_for(b_pull, is_me=True)
    b_asha = _person_for(b_pull, user_id=asha.id)

    live_expenses: list[tuple[str, str, int, int, int]] = []
    for step in range(1, 25):
        ts = f"2026-12-21T10:{step:02d}:00.000Z"
        op = rng.choice(["add_a", "add_b", "replay", "delete", "pay"])
        if op in ("add_a", "add_b"):
            amount = rng.randint(1, 5000) * 100
            half = amount // 2
            other = amount - half
            eid = f"e-sim-{step}"
            if op == "add_a":
                body = expense("g-sim", a_me, {a_me: half, "p-bala": other}, amount=amount, updated_at=ts)
                asha.push("expenses", eid, body)
                live_expenses.append((eid, "a", amount, half, other))
            else:
                body = expense("g-sim", b_me, {b_me: half, b_asha: other}, amount=amount, updated_at=ts)
                bala.push("expenses", eid, body)
                live_expenses.append((eid, "b", amount, half, other))
        elif op == "replay" and live_expenses:
            eid, who, amount, half, other = rng.choice(live_expenses)
            if who == "a":
                asha.push("expenses", eid, expense("g-sim", a_me, {a_me: half, "p-bala": other}, amount=amount, updated_at=ts))
            else:
                bala.push("expenses", eid, expense("g-sim", b_me, {b_me: half, b_asha: other}, amount=amount, updated_at=ts))
        elif op == "delete" and live_expenses:
            eid, *_ = live_expenses.pop(rng.randrange(len(live_expenses)))
            asha.push("expenses", eid, {"deleted": True, "updated_at": ts})
        elif op == "pay":
            amt = rng.randint(1, 2000) * 100
            asha.push("settlements", f"s-sim-{step}", {
                "group_id": "g-sim", "from_id": "p-bala", "to_id": a_me, "amount_minor": amt,
                "currency": "INR", "status": rng.choice(["PENDING_CONFIRMATION", "CONFIRMED", "NOT_RECEIVED"]),
                "utr": None, "date": "2026-12-21", "note": None, "updated_at": ts,
            })

        a_net = _net_balances(asha.pull(fresh=True))
        b_net = _net_balances(bala.pull(fresh=True))
        assert sum(a_net.values()) == 0
        assert sum(b_net.values()) == 0
        # Both phones agree on Asha's and Bala's net positions.
        assert a_net.get(a_me, 0) == b_net.get(b_asha, 0)
        assert a_net.get("p-bala", 0) == b_net.get(b_me, 0)
