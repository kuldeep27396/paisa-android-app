"""The AI readers answer a fixed number of photos per person per hour."""
import pytest

from app.ai import get_reader
from app.config import Settings
from app.main import app
from app.routers import ai as routers_ai

PHOTO = b"\xff\xd8fake-jpeg\xff\xd9"


def _settings() -> Settings:
    return Settings(ai_reads_per_hour=2)


def _post_receipt(client, phone):
    return client.post(
        "/api/v1/ai/parse-receipt",
        files={"image": ("bill.jpg", PHOTO, "image/jpeg")},
        data={"group_id": ""},
        headers=phone.headers,
    )


def test_reading_is_limited_per_user_per_hour(client, asha, monkeypatch):
    monkeypatch.setattr(routers_ai, "get_settings", _settings)
    app.dependency_overrides[get_reader] = lambda: lambda prompt, image: '{"total": 12}'
    assert _post_receipt(client, asha).status_code == 200
    assert _post_receipt(client, asha).status_code == 200
    blocked = _post_receipt(client, asha)
    assert blocked.status_code == 429
    assert "hour" in blocked.json()["detail"].lower()


def test_the_limit_does_not_follow_other_people(client, asha, bala, monkeypatch):
    monkeypatch.setattr(routers_ai, "get_settings", _settings)
    app.dependency_overrides[get_reader] = lambda: lambda prompt, image: '{"total": 12}'
    _post_receipt(client, asha)
    _post_receipt(client, asha)
    assert _post_receipt(client, bala).status_code == 200


def test_screenshots_share_the_same_counter(client, asha, monkeypatch):
    monkeypatch.setattr(routers_ai, "get_settings", _settings)
    app.dependency_overrides[get_reader] = lambda: lambda prompt, image: '{"total": 12}'
    assert _post_receipt(client, asha).status_code == 200
    assert _post_receipt(client, asha).status_code == 200
    blocked = client.post(
        "/api/v1/ai/parse-upi-screenshot",
        files={"image": ("upi.jpg", PHOTO, "image/jpeg")},
        headers=asha.headers,
    )
    assert blocked.status_code == 429