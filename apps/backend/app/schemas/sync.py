"""Pydantic wire schemas for the sync boundary (Task 14).

Collection-specific validation happens after choosing the schema from the path parameter.
Business rules (membership, visibility, exact share sums, allowed status transitions and
optimistic conflicts) remain inside `app/sync/`.
"""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt


MAX_AMOUNT_MINOR = 10_000_000_000_000


class _SyncBase(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str | None = Field(default=None, max_length=64)
    deleted: StrictBool | None = False
    updated_at: str | None = Field(default=None, max_length=40)
    expected_revision: StrictInt | None = Field(default=None, ge=1)


class PersonPush(_SyncBase):
    display_name: str | None = Field(default=None, max_length=120)
    is_me: StrictBool | None = False
    is_guest: StrictBool | None = None
    linked_user_id: str | None = Field(default=None, max_length=64)
    upi_vpa: str | None = Field(default=None, max_length=320)


class GroupPush(_SyncBase):
    name: str | None = Field(default=None, max_length=120)
    emoji: str | None = Field(default=None, max_length=16)
    simplify_debts: StrictBool | None = True
    archived: StrictBool | None = False
    member_ids: list[str] | None = None
    trip_start_date: str | None = Field(default=None, max_length=10)
    trip_end_date: str | None = Field(default=None, max_length=10)


class ExpenseShareIn(BaseModel):
    model_config = ConfigDict(extra="ignore")
    member_id: str = Field(min_length=1, max_length=64)
    owed_minor: StrictInt = Field(ge=0, le=MAX_AMOUNT_MINOR)
    split_value: float | int | None = None


class ExpenseItemIn(BaseModel):
    model_config = ConfigDict(extra="ignore")
    name: str = Field(max_length=200)
    amount_minor: StrictInt = Field(gt=0, le=MAX_AMOUNT_MINOR)
    member_ids: list[str]


class ExpensePush(_SyncBase):
    group_id: str | None = Field(default=None, max_length=64)
    title: str | None = Field(default=None, max_length=300)
    amount_minor: StrictInt | None = Field(default=None, gt=0, le=MAX_AMOUNT_MINOR)
    currency: str | None = Field(default="INR", min_length=3, max_length=3)
    payer_id: str | None = Field(default=None, max_length=64)
    split_method: Literal["equal", "exact", "percentage", "percent", "shares"] | None = None
    shares: list[ExpenseShareIn] | None = None
    date: str | None = Field(default=None, max_length=10)
    note: str | None = None
    source: str | None = Field(default="manual", max_length=16)
    category: str | None = Field(default=None, max_length=80)
    items: list[ExpenseItemIn] | None = None


class SettlementPush(_SyncBase):
    group_id: str | None = Field(default=None, max_length=64)
    from_id: str | None = Field(default=None, max_length=64)
    to_id: str | None = Field(default=None, max_length=64)
    amount_minor: StrictInt | None = Field(default=None, gt=0, le=MAX_AMOUNT_MINOR)
    currency: str | None = Field(default="INR", min_length=3, max_length=3)
    status: Literal["PENDING_CONFIRMATION", "CONFIRMED", "NOT_RECEIVED"] | None = None
    utr: str | None = Field(default=None, max_length=32)
    date: str | None = Field(default=None, max_length=10)
    note: str | None = None


class SyncPushResult(BaseModel):
    ok: bool = True
    kept: str | None = None
    revision: int | None = None
    unchanged: bool | None = None


class IncomingSettlementOut(BaseModel):
    id: str
    group_id: str
    from_user_id: str
    amount_minor: int
    date: str
    utr: str | None = None


class SyncPullPage(BaseModel):
    cursor: str
    people: list[dict]
    groups: list[dict]
    expenses: list[dict]
    settlements: list[dict]
    has_more: bool


PUSH_SCHEMAS: dict[str, type[_SyncBase]] = {
    "people": PersonPush,
    "groups": GroupPush,
    "expenses": ExpensePush,
    "settlements": SettlementPush,
}
