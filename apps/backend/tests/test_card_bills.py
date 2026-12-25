"""Private opt-in credit card bill review sync (Task 21B)."""
from app.db import SessionLocal
from app.models import CardBillReview


def _review(**extra):
    return {
        "card_id": "hdfc-regalia-gold",
        "period": "2026-12",
        "currency": "INR",
        "total_due_minor": 1_240_000,
        "minimum_due_minor": 62_000,
        "due_date": "2027-01-15",
        "fees_minor": 0,
        "interest_minor": 15_000,
        "reviewed_at": "2026-12-25T10:00:00.000Z",
        "updated_at": "2026-12-25T10:00:00.000Z",
        **extra,
    }


def test_private_card_bill_review_strict_fields_isolation_and_deletion(client, asha, bala):
    # Extra sensitive fields (pdf, password, raw_text, card_number, cvv, transactions, statement_text) must be rejected with 422.
    for forbidden in ("pdf", "password", "raw_text", "card_number", "cvv", "transactions", "statement_text"):
        bad = client.put("/api/v1/card-bill-reviews/rev-bad", json=_review(**{forbidden: "secret"}), headers=asha.headers)
        assert bad.status_code == 422, f"expected 422 for {forbidden}"

    # Raw PDF bytes uploaded directly to card-bill-reviews must be rejected.
    raw_pdf = client.put(
        "/api/v1/card-bill-reviews/rev-pdf",
        content=b"%PDF-1.7 fake statement bytes",
        headers={**asha.headers, "Content-Type": "application/pdf"},
    )
    assert raw_pdf.status_code == 422

    saved = client.put("/api/v1/card-bill-reviews/rev-1", json=_review(), headers=asha.headers)
    assert saved.status_code == 200
    assert saved.json()["revision"] == 1
    assert saved.headers["cache-control"] == "no-store"

    # Bala cannot read, overwrite or delete Asha's review, and it never leaks into sync pull.
    assert bala.get("/api/v1/card-bill-reviews").json()["reviews"] == []
    assert client.put("/api/v1/card-bill-reviews/rev-1", json=_review(), headers=bala.headers).status_code == 404
    assert client.delete("/api/v1/card-bill-reviews/rev-1", headers=bala.headers).status_code == 404
    bala_pull = bala.pull(fresh=True)
    assert "card_bill_reviews" not in bala_pull

    # Optimistic revision conflict.
    stale = client.put("/api/v1/card-bill-reviews/rev-1", json=_review(expected_revision=99), headers=asha.headers)
    assert stale.status_code == 409
    updated = client.put("/api/v1/card-bill-reviews/rev-1", json=_review(total_due_minor=1_300_000, expected_revision=1), headers=asha.headers)
    assert updated.status_code == 200 and updated.json()["revision"] == 2

    # Account deletion deletes all card bill reviews cleanly.
    reauth = client.post("/api/v1/auth/reauth", json={"password": "correct horse"}, headers=asha.headers).json()["reauth_token"]
    assert client.delete("/api/v1/users/me", headers={**asha.headers, "X-Reauth-Token": reauth}).status_code == 204
    with SessionLocal() as db:
        assert db.query(CardBillReview).filter(CardBillReview.owner_id == asha.id).count() == 0
