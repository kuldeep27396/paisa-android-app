"""Tasks 21 & 22: Decimal/Pydantic AI parsing and empty-upload quota safety."""
import pytest

from app.ai import MAX_AI_AMOUNT_MINOR, get_reader, receipt_draft, to_minor
from app.main import app


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        (120, 12000),
        (120.5, 12050),
        ("₹1,234.50", 123450),
        ("Rs. 450", 45000),
        ("120.505", None),  # extra precision rejected
        (-10, None),
        (0, None),
        (True, None),
        (False, None),
        ("NaN", None),
        (float("inf"), None),
        ("12.34.56", None),
        (MAX_AI_AMOUNT_MINOR // 100 + 1, None),
    ],
)
def test_to_minor_uses_strict_decimal_validation(raw, expected):
    assert to_minor(raw) == expected


def test_receipt_draft_ignores_unknown_fields_and_out_of_range_dates():
    draft = receipt_draft(
        '{"title":"Cafe","total":"₹340.00","date":"1999-01-01","extra":"ignored","line_items":[{"name":"Coffee","amount":"170.00","bad":true}]}',
        "g1",
    )
    assert draft["amount_minor"] == 34000
    assert draft["date"] is None
    assert draft["line_items"] == [{"name": "Coffee", "amount_minor": 17000}]


def test_empty_upload_does_not_charge_read_quota(client, asha):
    calls = 0

    def fake_reader(_prompt, _data):
        nonlocal calls
        calls += 1
        return '{"total": 100}'

    app.dependency_overrides[get_reader] = lambda: fake_reader
    res = client.post("/api/v1/ai/parse-receipt", files={"image": ("empty.jpg", b"", "image/jpeg")}, headers=asha.headers)
    assert res.status_code == 422
    assert calls == 0
