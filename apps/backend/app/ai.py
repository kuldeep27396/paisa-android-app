"""
Reading bill photos and payment screenshots.

The picture is held in memory for the length of one request and never written anywhere. With AI_PROVIDER=local
it goes to a model running on your own machine (an Ollama server, by default Gemma 3) and to nobody else.
Whatever the model answers is cleaned here: the app only ever receives whole paise, valid days and plain names,
and it always shows the result to the person as a draft to check.
"""
import base64
import json
import re
from collections.abc import Callable
from datetime import datetime

import httpx
from fastapi import HTTPException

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

# A reader takes (prompt, image bytes) and returns the model's text. Tests swap in their own.
Reader = Callable[[str, bytes], str]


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
    """Rupees as the model wrote them, into whole paise. Anything that is not a positive amount is None."""
    if isinstance(value, bool):
        return None
    if isinstance(value, str):
        cleaned = re.sub(r"[^\d.]", "", value)
        if cleaned.count(".") > 1 or not re.search(r"\d", cleaned):
            return None
        value = float(cleaned)
    if not isinstance(value, (int, float)) or value != value or value in (float("inf"), float("-inf")):
        return None
    paise = round(value * 100)
    return paise if 0 < paise <= 10_000_000_00 else None


def _day(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    try:
        return datetime.strptime(value.strip(), "%Y-%m-%d").strftime("%Y-%m-%d")
    except ValueError:
        return None


def receipt_draft(text: str, group_id: str | None) -> dict:
    read = _json(text)
    lines = []
    for line in read.get("line_items") if isinstance(read.get("line_items"), list) else []:
        amount = to_minor(line.get("amount")) if isinstance(line, dict) else None
        if amount is not None and isinstance(line.get("name"), str) and line["name"].strip():
            lines.append({"name": line["name"].strip()[:200], "amount_minor": amount})
    title = read.get("title")
    category = read.get("category")
    return {
        "title": title.strip()[:300] if isinstance(title, str) and title.strip() else None,
        "amount_minor": to_minor(read.get("total")), "currency": "INR",
        # A bill does not say who paid or who shared it; the person fills that in.
        "payer": None, "split_method": "equal", "participants": [], "group_id": group_id or None,
        "date": _day(read.get("date")),
        "category": category.strip()[:80] if isinstance(category, str) and category.strip() else None,
        "line_items": lines,
    }


def screenshot_reading(text: str) -> dict:
    read = _json(text)
    digits = re.sub(r"\D", "", str(read.get("utr") or ""))
    return {"amount_minor": to_minor(read.get("amount")), "utr": digits if len(digits) == 12 else None}
