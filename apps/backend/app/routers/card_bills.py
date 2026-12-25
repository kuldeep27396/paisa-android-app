"""Private opt-in sync for structured credit card statement summaries (Task 21B).

Strictly owner-scoped; extra fields (PDF, password, raw text, card number, CVV) are rejected with 422.
Never exposed in shared group feeds, public pages, AI endpoints or card-offer suggestions.
"""
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field, StrictInt

from ..db import DbSession
from ..models import CardBillReview, User
from ..security import current_user, require_terms
from ..sync import MAX_AMOUNT_MINOR, is_day, normalize_updated_at

router = APIRouter(prefix="/api/v1/card-bill-reviews", tags=["card-bill-reviews"])


class CardBillReviewIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    card_id: str = Field(min_length=1, max_length=80)
    period: str = Field(pattern=r"^\d{4}-\d{2}$")
    currency: str = Field(default="INR", min_length=3, max_length=3)
    total_due_minor: StrictInt | None = Field(default=None, ge=0, le=MAX_AMOUNT_MINOR)
    minimum_due_minor: StrictInt | None = Field(default=None, ge=0, le=MAX_AMOUNT_MINOR)
    due_date: str | None = Field(default=None, max_length=10)
    fees_minor: StrictInt | None = Field(default=None, ge=0, le=MAX_AMOUNT_MINOR)
    interest_minor: StrictInt | None = Field(default=None, ge=0, le=MAX_AMOUNT_MINOR)
    reviewed_at: str = Field(min_length=10, max_length=40)
    updated_at: str | None = Field(default=None, max_length=40)
    expected_revision: StrictInt | None = Field(default=None, ge=1)


def _out(row: CardBillReview) -> dict:
    return {
        "id": row.id,
        "card_id": row.card_id,
        "period": row.period,
        "currency": row.currency,
        "total_due_minor": row.total_due_minor,
        "minimum_due_minor": row.minimum_due_minor,
        "due_date": row.due_date,
        "fees_minor": row.fees_minor,
        "interest_minor": row.interest_minor,
        "reviewed_at": row.reviewed_at,
        "updated_at": row.updated_at,
        "deleted": row.deleted,
        "revision": row.revision,
    }


@router.get("")
def list_reviews(db: DbSession, user: User = Depends(current_user), include_deleted: bool = Query(default=False)):
    query = db.query(CardBillReview).filter(CardBillReview.owner_id == user.id)
    if not include_deleted:
        query = query.filter(CardBillReview.deleted.is_(False))
    rows = query.order_by(CardBillReview.period.desc(), CardBillReview.reviewed_at.desc()).all()
    return {"reviews": [_out(r) for r in rows]}


@router.put("/{review_id}")
def upsert_review(review_id: str, body: CardBillReviewIn, db: DbSession, user: User = Depends(current_user)):
    require_terms(user)
    if not review_id or len(review_id) > 64:
        raise HTTPException(422, "Invalid review id.")
    if body.due_date is not None and not is_day(body.due_date):
        raise HTTPException(422, "The due date was not a valid day.")
    row = db.get(CardBillReview, review_id)
    if row is not None and row.owner_id != user.id:
        raise HTTPException(404, "That bill review could not be found.")
    if row is not None and body.expected_revision is not None and body.expected_revision != row.revision:
        raise HTTPException(409, "That bill review changed on another device.")
    updated_at = normalize_updated_at(body.updated_at)
    reviewed_at = normalize_updated_at(body.reviewed_at)
    if row is None:
        row = CardBillReview(
            id=review_id,
            owner_id=user.id,
            card_id=body.card_id.strip(),
            period=body.period,
            currency=body.currency.upper(),
            total_due_minor=body.total_due_minor,
            minimum_due_minor=body.minimum_due_minor,
            due_date=body.due_date,
            fees_minor=body.fees_minor,
            interest_minor=body.interest_minor,
            reviewed_at=reviewed_at,
            updated_at=updated_at,
            deleted=False,
            revision=1,
        )
        db.add(row)
    else:
        row.card_id = body.card_id.strip()
        row.period = body.period
        row.currency = body.currency.upper()
        row.total_due_minor = body.total_due_minor
        row.minimum_due_minor = body.minimum_due_minor
        row.due_date = body.due_date
        row.fees_minor = body.fees_minor
        row.interest_minor = body.interest_minor
        row.reviewed_at = reviewed_at
        row.updated_at = updated_at
        row.deleted = False
        row.revision += 1
    return _out(row)


@router.delete("/{review_id}")
def delete_review(review_id: str, db: DbSession, user: User = Depends(current_user)):
    row = db.get(CardBillReview, review_id)
    if row is None or row.owner_id != user.id:
        raise HTTPException(404, "That bill review could not be found.")
    if not row.deleted:
        row.deleted = True
        row.updated_at = normalize_updated_at(None)
        row.revision += 1
    return {"deleted": True, "revision": row.revision}


@router.delete("")
def clear_all_reviews(db: DbSession, confirm: bool = Query(default=False), user: User = Depends(current_user)):
    if not confirm:
        raise HTTPException(400, "Confirm deletion before clearing all saved bill reviews.")
    count = db.query(CardBillReview).filter(CardBillReview.owner_id == user.id).delete()
    return {"deleted": True, "count": count}
