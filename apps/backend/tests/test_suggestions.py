"""A card the person typed in can be offered to the shared list."""
from sqlalchemy import select

from app.config import Settings
from app.db import SessionLocal
from app.models import CardSuggestion
from app.routers import ai as routers_ai

BODY = {"bank": "  HDFC  ", "name": "  Millennia  ", "base_percent": 1.0, "percents": {"shopping": 5.0, "nonsense": 3, "dining": 1.0, "travel": 140, "groceries": -2}}


def test_suggestion_is_stored_cleaned(client, asha):
    assert asha.post("/api/v1/card-offers/suggestions", json=dict(BODY, idempotency_key="s1")).status_code == 204
    with SessionLocal() as db:
        row = db.scalar(select(CardSuggestion))
    # Unknown kinds, rates outside 0-100 and a rate equal to the base are dropped; text fields are trimmed.
    assert row.bank == "HDFC"
    assert row.name == "Millennia"
    assert row.percents == {"shopping": 5.0}
    assert row.base_percent == 1.0


def test_suggestion_needs_a_name_and_a_real_rate(client, asha):
    bad = asha.post("/api/v1/card-offers/suggestions", json={"bank": "", "name": "", "base_percent": 140, "percents": {}})
    assert bad.status_code == 422
    blank = asha.post("/api/v1/card-offers/suggestions", json={"bank": "   ", "name": "   ", "base_percent": 1, "percents": {}})
    assert blank.status_code == 422


def test_suggestions_are_limited_per_day(client, asha, monkeypatch):
    monkeypatch.setattr(routers_ai, "get_settings", lambda: Settings(card_suggestions_per_day=1))
    assert asha.post("/api/v1/card-offers/suggestions", json=dict(BODY, idempotency_key="s2")).status_code == 204
    blocked = asha.post("/api/v1/card-offers/suggestions", json=dict(BODY, idempotency_key="s3"))
    assert blocked.status_code == 429


def test_suggestions_need_sign_in(client):
    answer = client.post("/api/v1/card-offers/suggestions", json=BODY, headers={"Idempotency-Key": "s4"})
    assert answer.status_code == 401


def test_a_rate_that_rounds_to_the_base_is_dropped(client, asha):
    body = {"bank": "HDFC", "name": "Millennia", "base_percent": 1.0, "percents": {"shopping": 1.001, "dining": 2.0}}
    assert asha.post("/api/v1/card-offers/suggestions", json=dict(body, idempotency_key="s5")).status_code == 204
    with SessionLocal() as db:
        row = db.scalar(select(CardSuggestion))
    assert row.percents == {"dining": 2.0}
    assert row.base_percent == 1.0