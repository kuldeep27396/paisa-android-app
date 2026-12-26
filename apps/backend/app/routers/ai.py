import json
import logging
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import anyio
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..ai import RECEIPT_PROMPT, SCREENSHOT_PROMPT, Reader, get_reader, reading_available, receipt_draft, screenshot_reading
from ..config import get_settings
from ..db import DbSession, commit_isolated
from ..models import AiRead, CardSuggestion, User
from ..observability import log_event
from ..security import current_user

router = APIRouter(prefix="/api/v1", tags=["reading"])
log = logging.getLogger("paisa.ai")
CARD_OFFERS = json.loads((Path(__file__).resolve().parent.parent / "data" / "card_offers.json").read_text())
_inference_slots = anyio.Semaphore(2)

SPEND_KIND_KEYS = {"dining", "groceries", "transport", "bills", "shopping", "entertainment", "travel", "other"}


class CardSuggestionIn(BaseModel):
    bank: str = Field(min_length=1, max_length=80)
    name: str = Field(min_length=1, max_length=120)
    base_percent: float = Field(ge=0, le=100)
    percents: dict[str, float] = {}


async def _picture(image: UploadFile) -> bytes:
    data = await image.read(get_settings().max_upload_bytes + 1)
    if not data:
        raise HTTPException(422, "There is no photo to read.")
    if len(data) > get_settings().max_upload_bytes:
        raise HTTPException(422, "That photo is too large. Try a smaller one.")
    return data


def _count_read(user: User) -> None:
    """One read costs the local model real time; each person gets AI_READS_PER_HOUR an hour."""
    settings = get_settings()
    since = datetime.now(timezone.utc) - timedelta(hours=1)

    def _record(iso: Session) -> bool:
        if iso.query(AiRead).filter(AiRead.user_id == user.id, AiRead.created_at > since).count() >= settings.ai_reads_per_hour:
            return False
        iso.add(AiRead(user_id=user.id))
        return True

    if not commit_isolated(_record):
        log_event(log, logging.WARNING, "ai.rate_limited", limit=settings.ai_reads_per_hour)
        raise HTTPException(429, "You have read a lot of photos this hour. Wait a while, or type it in by hand.")


@router.get("/ai/capabilities")
def capabilities():
    """Whether reading photos is switched on here, so the app can say so before asking for one. Says nothing about anyone."""
    available = reading_available()
    return {"receipt_reading": available, "screenshot_reading": available}


@router.post("/ai/parse-receipt")
async def parse_receipt(image: UploadFile = File(...), group_id: str = Form(default=""), user: User = Depends(current_user), reader: Reader = Depends(get_reader)):
    """Returns a draft for the person to check. Nothing is saved here, and the photo is dropped when this returns."""
    data = await _picture(image)
    _count_read(user)
    started = time.monotonic()
    try:
        async with _inference_slots:
            raw = await anyio.to_thread.run_sync(reader, RECEIPT_PROMPT, data)
    except Exception as error:
        log_event(log, logging.ERROR, "ai.read", kind="receipt", size_bytes=len(data), duration_ms=round((time.monotonic() - started) * 1000, 1), outcome="error", exc_type=error.__class__.__name__)
        raise
    log_event(log, logging.INFO, "ai.read", kind="receipt", size_bytes=len(data), duration_ms=round((time.monotonic() - started) * 1000, 1), outcome="ok")
    return receipt_draft(raw, group_id or None)


@router.post("/ai/parse-upi-screenshot")
async def parse_upi_screenshot(image: UploadFile = File(...), user: User = Depends(current_user), reader: Reader = Depends(get_reader)):
    data = await _picture(image)
    _count_read(user)
    started = time.monotonic()
    try:
        async with _inference_slots:
            raw = await anyio.to_thread.run_sync(reader, SCREENSHOT_PROMPT, data)
    except Exception as error:
        log_event(log, logging.ERROR, "ai.read", kind="upi_screenshot", size_bytes=len(data), duration_ms=round((time.monotonic() - started) * 1000, 1), outcome="error", exc_type=error.__class__.__name__)
        raise
    log_event(log, logging.INFO, "ai.read", kind="upi_screenshot", size_bytes=len(data), duration_ms=round((time.monotonic() - started) * 1000, 1), outcome="ok")
    return screenshot_reading(raw)


@router.post("/ai/parse-voice")
def parse_voice(user: User = Depends(current_user)):
    # Speech is turned into text on the phone; the app never calls this.
    raise HTTPException(501, "Speech is read on the phone, not on the server.")


@router.get("/card-offers")
def card_offers():
    """The shared list of credit cards. Approximate rates, not checked against each bank's current terms."""
    return CARD_OFFERS


@router.post("/card-offers/suggestions", status_code=204)
def suggest_card_offer(body: CardSuggestionIn, db: DbSession, user: User = Depends(current_user)):
    """Keeps an offered card for review. Name and rates only: a card number does not exist in the app."""
    day_ago = datetime.now(timezone.utc) - timedelta(days=1)
    if db.query(CardSuggestion).filter(CardSuggestion.user_id == user.id, CardSuggestion.created_at > day_ago).count() >= get_settings().card_suggestions_per_day:
        raise HTTPException(429, "That is a lot of cards for one day. Try again tomorrow.")
    bank = body.bank.strip()
    name = body.name.strip()
    if not bank or not name:
        raise HTTPException(422, "Type the card's name and its bank.")
    base = round(body.base_percent, 2)
    percents = {kind: round(value, 2) for kind, value in body.percents.items() if kind in SPEND_KIND_KEYS and 0 <= value <= 100 and round(value, 2) != base}
    db.add(CardSuggestion(user_id=user.id, bank=bank, name=name, base_percent=base, percents=percents))
    log_event(log, logging.INFO, "card_offer.suggested", rate_keys=len(percents))
    return Response(status_code=204)
