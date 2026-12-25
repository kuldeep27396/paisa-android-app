"""
Reading bill photos and payment screenshots.

The picture is held in memory for the length of one request and never written anywhere. With AI_PROVIDER=local
it goes to a model running on your own machine (an Ollama server, by default Gemma 3) and to nobody else.
Whatever the model answers is cleaned here using Decimal and Pydantic validation: the app only ever receives
whole paise, valid days and plain names, and it always shows the result to the person as a draft to check.
"""
import base64
import json
import re
from collections.abc import Callable
from datetime import datetime
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

import httpx
from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict

from .config import get_settings

RECEIPT_PROMPT = (
    "You are reading a photo of a shop or restaurant bill from India. Answer with JSON only, with these keys: "
    '"title" (the shop or restaurant name, or a short description), "total" (the final amount to pay as a number in rupees), '
    '"date" (YYYY-MM-DD, or null if not printed), "category" (one of: Food & Drink, Groceries, Transport, Shopping, '
    'Entertainment, Bills & Utilities, Health, Travel, or null), "line_items" (a list of {"name", "amount"} with each '
    "printed line and its amount in rupees; leave out taxes, totals and discounts). Use null for anything you cannot read. Do not guess."
)
SCREENSHOT_PROMPT = (
    "You are reading a screenshot of a UPI payment confirmation from India. Answer with JSON only, with these keys: "
    '"amount" (the amount paid as a number in rupees, or null), "utr" (the 12-digit UPI reference or transaction number as a string, or null). Do not guess.'
)

# Max amount accepted from OCR/AI photo reading (₹1 crore); lower than ledger MAX_AMOUNT_MINOR as a safety guard.
MAX_AI_AMOUNT_MINOR = 1_000_000_000

# A reader takes (prompt, image bytes) and returns the model's text. Tests swap in their own.
Reader = Callable[[str, bytes], str]


class _LineItemPayload(BaseModel):
    model_config = ConfigDict(extra="ignore")
    name: object = None
    amount: object = None


class _ReceiptPayload(BaseModel):
    model_config = ConfigDict(extra="ignore")
    title: object = None
    total: object = None
    date: object = None
    category: object = None
    line_items: object = None


class _ScreenshotPayload(BaseModel):
    model_config = ConfigDict(extra="ignore")
    amount: object = None
    utr: object = None


def _local_reader(prompt: str, image: bytes) -> str:
    settings = get_settings()
    try:
        answer = httpx.post(
            f"{settings.local_ai_url.rstrip('/')}/api/generate",
            json={"model": settings.local_ai_model, "prompt": prompt, "images": [base64.b64encode(image).decode()], "format": "json", "stream": False, "options": {"temperature": 0}},
            timeout=settings.local_ai_timeout_seconds,
        )
        answer.raise_for_status()
        return str(answer.json().get("response", ""))
    except (httpx.HTTPError, ValueError) as error:
        raise HTTPException(status_code=503, detail="The photo could not be read just now. Try again, or type it in.") from error


def reading_available() -> bool:
    """True when a reader is configured, so the app can say so before asking for a photo."""
    return get_settings().ai_provider == "local"


def get_reader() -> Reader:
    if reading_available():
        return _local_reader
    raise HTTPException(status_code=503, detail="Reading photos is not set up on this server yet. Type it in instead.")


def _json(text: str) -> dict:
    match = re.search(r"\{.*\}", text, re.DOTALL)
    try:
        parsed = json.loads(match.group(0)) if match else None
    except ValueError:
        parsed = None
    return parsed if isinstance(parsed, dict) else {}


def to_minor(value: object) -> int | None:
    """Rupees as the model wrote them, into whole paise using Decimal.
    Rejects booleans, negatives, non-finite values, malformed strings, >2 decimal places, and over-cap amounts."""
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        try:
            dec = Decimal(str(value))
        except InvalidOperation:
            return None
    elif isinstance(value, str):
        raw = value.strip()
        if not raw or "-" in raw:
            return None
        # Allow Indian/western commas and rupee prefix only; reject unexpected letters or extra signs.
        cleaned = re.sub(r"^(?:₹|rs\.?|inr)\s*", "", raw, flags=re.IGNORECASE).replace(",", "").strip()
        if not re.fullmatch(r"\d+(?:\.\d+)?", cleaned):
            return None
        try:
            dec = Decimal(cleaned)
        except InvalidOperation:
            return None
    else:
        return None
    if not dec.is_finite() or dec <= 0:
        return None
    # Strings with >2 decimal places are strictly rejected. For binary floats, allow tiny IEEE-754 noise (e.g. 0.1 + 0.2).
    if isinstance(value, float):
        rounded = dec.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        if abs(dec - rounded) > Decimal("1e-9"):
            return None
        dec = rounded
    else:
        exponent = dec.as_tuple().exponent
        if isinstance(exponent, int) and exponent < -2:
            return None
    paise = int((dec * 100).to_integral_exact())
    return paise if 0 < paise <= MAX_AI_AMOUNT_MINOR else None


def _day(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    try:
        parsed = datetime.strptime(value.strip(), "%Y-%m-%d")
    except ValueError:
        return None
    return parsed.strftime("%Y-%m-%d") if 2015 <= parsed.year <= 2035 else None


def receipt_draft(text: str, group_id: str | None) -> dict:
    payload = _ReceiptPayload.model_validate(_json(text))
    lines = []
    for raw_line in payload.line_items if isinstance(payload.line_items, list) else []:
        if not isinstance(raw_line, dict):
            continue
        item = _LineItemPayload.model_validate(raw_line)
        amount = to_minor(item.amount)
        if amount is not None and isinstance(item.name, str) and item.name.strip():
            lines.append({"name": item.name.strip()[:200], "amount_minor": amount})
    title = payload.title
    category = payload.category
    return {
        "title": title.strip()[:300] if isinstance(title, str) and title.strip() else None,
        "amount_minor": to_minor(payload.total), "currency": "INR",
        # A bill does not say who paid or who shared it; the person fills that in.
        "payer": None, "split_method": "equal", "participants": [], "group_id": group_id or None,
        "date": _day(payload.date),
        "category": category.strip()[:80] if isinstance(category, str) and category.strip() else None,
        "line_items": lines,
    }


def screenshot_reading(text: str) -> dict:
    payload = _ScreenshotPayload.model_validate(_json(text))
    digits = re.sub(r"\D", "", str(payload.utr or ""))
    return {"amount_minor": to_minor(payload.amount), "utr": digits if len(digits) == 12 else None}
