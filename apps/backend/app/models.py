"""
Tables.

People, groups, expenses and payments are the four synced collections. A phone names people by its own ids, so
shared records store a *canonical* key for each person instead:
  - "u:<user id>"   someone with an account
  - "g:<person id>" a guest, named after the record of the person who first added them
`app/sync.py` turns a phone's ids into these keys on the way in, and back into the caller's own ids on the way out.
"""
from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import JSON, BigInteger, Boolean, DateTime, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint, text
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base


def new_id() -> str:
    return str(uuid4())


def now() -> datetime:
    return datetime.now(timezone.utc)


class Counter(Base):
    __tablename__ = "counters"
    name: Mapped[str] = mapped_column(String(32), primary_key=True)
    value: Mapped[int] = mapped_column(Integer, default=0)


class User(Base):
    __tablename__ = "users"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    email: Mapped[str | None] = mapped_column(String(320), unique=True)
    password_hash: Mapped[str | None] = mapped_column(String(255))
    google_sub: Mapped[str | None] = mapped_column(String(64), unique=True)
    # The Clerk user id ("user_...") when this account signs in through Clerk.
    clerk_id: Mapped[str | None] = mapped_column(String(64), unique=True)
    display_name: Mapped[str] = mapped_column(String(120))
    username: Mapped[str | None] = mapped_column(String(30), unique=True)
    upi_vpa: Mapped[str | None] = mapped_column(String(320))
    provider: Mapped[str] = mapped_column(String(16), default="email")
    # True once the person opened the link in a confirmation email. Google sign-in sets it on the spot.
    email_verified: Mapped[bool] = mapped_column(Boolean, default=False)
    # Null until the person accepts the terms; sync and sharing stay refused until then.
    terms_accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class RefreshToken(Base):
    __tablename__ = "refresh_tokens"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    # Only a hash is kept: a copy of this table cannot be used to sign in.
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    revoked: Mapped[bool] = mapped_column(Boolean, default=False)


class Person(Base):
    """One entry in one account's own list of people. At most one live row per (owner, canon):
    deleted rows may share canon so a deleted contact can be re-added later."""
    __tablename__ = "people"
    __table_args__ = (
        Index("uq_people_live_canon", "owner_id", "canon", unique=True, sqlite_where=text("deleted = 0"), postgresql_where=text("deleted = false")),
    )
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    owner_id: Mapped[str] = mapped_column(String(36), index=True)
    display_name: Mapped[str] = mapped_column(String(120))
    is_me: Mapped[bool] = mapped_column(Boolean, default=False)
    canon: Mapped[str] = mapped_column(String(80), index=True)
    upi_vpa: Mapped[str | None] = mapped_column(String(320))
    updated_at: Mapped[str] = mapped_column(String(40))
    deleted: Mapped[bool] = mapped_column(Boolean, default=False)
    revision: Mapped[int] = mapped_column(Integer, default=1)
    seq: Mapped[int] = mapped_column(Integer, index=True)


class Group(Base):
    __tablename__ = "groups"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    owner_id: Mapped[str] = mapped_column(String(36), index=True)
    name: Mapped[str] = mapped_column(String(120))
    emoji: Mapped[str | None] = mapped_column(String(16))
    simplify_debts: Mapped[bool] = mapped_column(Boolean, default=True)
    archived: Mapped[bool] = mapped_column(Boolean, default=False)
    trip_start_date: Mapped[str | None] = mapped_column(String(10))
    trip_end_date: Mapped[str | None] = mapped_column(String(10))
    updated_at: Mapped[str] = mapped_column(String(40))
    deleted: Mapped[bool] = mapped_column(Boolean, default=False)
    revision: Mapped[int] = mapped_column(Integer, default=1)
    seq: Mapped[int] = mapped_column(Integer, index=True)


class GroupMember(Base):
    __tablename__ = "group_members"
    group_id: Mapped[str] = mapped_column(ForeignKey("groups.id", ondelete="CASCADE"), primary_key=True)
    canon: Mapped[str] = mapped_column(String(80), primary_key=True)
    # False once someone was taken out: they are told the group is gone, and see nothing more of it.
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    __table_args__ = (Index("ix_group_members_canon", "canon"),)


class Expense(Base):
    __tablename__ = "expenses"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    owner_id: Mapped[str] = mapped_column(String(36), index=True)
    # Null for a personal expense, which only its owner sees.
    group_id: Mapped[str | None] = mapped_column(String(64), index=True)
    title: Mapped[str] = mapped_column(String(300))
    amount_minor: Mapped[int] = mapped_column(BigInteger)
    currency: Mapped[str] = mapped_column(String(3), default="INR")
    payer: Mapped[str] = mapped_column(String(80))
    split_method: Mapped[str] = mapped_column(String(16))
    # [{"member": canon, "owed_minor": int, "split_value": number | null}]
    shares: Mapped[list] = mapped_column(JSON)
    date: Mapped[str] = mapped_column(String(10))
    note: Mapped[str | None] = mapped_column(Text)
    source: Mapped[str] = mapped_column(String(16), default="manual")
    category: Mapped[str | None] = mapped_column(String(80))
    # null, or [{"name": str, "amount_minor": int, "members": [canon]}]
    items: Mapped[list | None] = mapped_column(JSON)
    updated_at: Mapped[str] = mapped_column(String(40))
    deleted: Mapped[bool] = mapped_column(Boolean, default=False)
    revision: Mapped[int] = mapped_column(Integer, default=1)
    seq: Mapped[int] = mapped_column(Integer, index=True)


class Settlement(Base):
    __tablename__ = "settlements"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    owner_id: Mapped[str] = mapped_column(String(36), index=True)
    group_id: Mapped[str] = mapped_column(String(64), index=True)
    from_canon: Mapped[str] = mapped_column(String(80))
    to_canon: Mapped[str] = mapped_column(String(80), index=True)
    amount_minor: Mapped[int] = mapped_column(BigInteger)
    currency: Mapped[str] = mapped_column(String(3), default="INR")
    status: Mapped[str] = mapped_column(String(24))
    utr: Mapped[str | None] = mapped_column(String(32))
    date: Mapped[str] = mapped_column(String(10))
    note: Mapped[str | None] = mapped_column(Text)
    updated_at: Mapped[str] = mapped_column(String(40))
    deleted: Mapped[bool] = mapped_column(Boolean, default=False)
    revision: Mapped[int] = mapped_column(Integer, default=1)
    seq: Mapped[int] = mapped_column(Integer, index=True)


class Friendship(Base):
    __tablename__ = "friendships"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    requester_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    addressee_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    # pending, accepted, declined, blocked
    status: Mapped[str] = mapped_column(String(12), default="pending")
    # Who made the block, when blocked. A block made by answering a request points the other way, so direction alone cannot say.
    blocked_by_id: Mapped[str | None] = mapped_column(String(36))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    __table_args__ = (UniqueConstraint("requester_id", "addressee_id"),)


class Invite(Base):
    __tablename__ = "invites"
    token: Mapped[str] = mapped_column(String(64), primary_key=True)
    kind: Mapped[str] = mapped_column(String(8))
    inviter_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    group_id: Mapped[str | None] = mapped_column(String(64))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class IdempotentAnswer(Base):
    """The answer already given to a write, kept so the same key gets the same answer and is applied once."""
    __tablename__ = "idempotent_answers"
    user_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    key: Mapped[str] = mapped_column(String(80), primary_key=True)
    route: Mapped[str] = mapped_column(String(120))
    request_hash: Mapped[str | None] = mapped_column(String(64))
    body: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class DeletionRequest(Base):
    """Sent from the website's delete-account page by someone who cannot sign in. Worked by the owner (see routers/admin.py)."""
    __tablename__ = "account_deletion_requests"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    email: Mapped[str] = mapped_column(String(320))
    username: Mapped[str | None] = mapped_column(String(60))
    reason: Mapped[str | None] = mapped_column(Text)
    # pending, fulfilled, rejected
    status: Mapped[str] = mapped_column(String(16), default="pending", index=True)
    fulfilled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    handled_user_id: Mapped[str | None] = mapped_column(String(36))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class RateHit(Base):
    """One counted attempt against a per-person or global ceiling (sign-ups, lookups, requests)."""
    __tablename__ = "rate_hits"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    key: Mapped[str] = mapped_column(String(320), index=True)
    action: Mapped[str] = mapped_column(String(32), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Report(Base):
    """A report about a person or a shared entry, reviewed by the owner. Holds no copy of the entry itself."""
    __tablename__ = "reports"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    reporter_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    target_user_id: Mapped[str | None] = mapped_column(String(36), index=True)
    kind: Mapped[str] = mapped_column(String(16))
    reference_id: Mapped[str | None] = mapped_column(String(64))
    details: Mapped[str | None] = mapped_column(Text)
    # pending, dismissed, blocked
    status: Mapped[str] = mapped_column(String(16), default="pending", index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class LoginAttempt(Base):
    """One wrong password for an email address. Enough of them in a short time locks sign-in for that address for a while."""
    __tablename__ = "login_attempts"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    email: Mapped[str] = mapped_column(String(320), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class PasswordReset(Base):
    """A link sent by email to choose a new password. Only a hash of its token is kept, and it works once."""
    __tablename__ = "password_resets"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class EmailVerification(Base):
    """A link sent by email to confirm the address on the account. Same shape and rules as a password reset."""
    __tablename__ = "email_verifications"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class AiRead(Base):
    """One bill or screenshot read, kept for an hour so one person cannot wear out the local model."""
    __tablename__ = "ai_reads"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(String(36), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class CardSuggestion(Base):
    """A card name and rates someone offered for the shared list. Reviewed by a person before it joins the list."""
    __tablename__ = "card_suggestions"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    bank: Mapped[str] = mapped_column(String(80))
    name: Mapped[str] = mapped_column(String(120))
    base_percent: Mapped[float] = mapped_column(Float)
    percents: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class BackupSnapshot(Base):
    """Metadata only for an optional encrypted cloud backup stored in private object storage."""
    __tablename__ = "backup_snapshots"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    owner_id: Mapped[str] = mapped_column(String(36), index=True)
    object_path: Mapped[str] = mapped_column(String(180), unique=True)
    object_url: Mapped[str | None] = mapped_column(String(500))
    format_version: Mapped[int] = mapped_column(Integer, default=1)
    size_bytes: Mapped[int] = mapped_column(Integer)
    sha256: Mapped[str] = mapped_column(String(64))
    # pending, ready, deleting, deleted, failed
    state: Mapped[str] = mapped_column(String(16), default="pending", index=True)
    idempotency_key: Mapped[str | None] = mapped_column(String(80))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    __table_args__ = (
        UniqueConstraint("owner_id", "idempotency_key", name="uq_backup_snapshots_owner_key"),
        Index("ix_backup_snapshots_owner_created", "owner_id", "created_at"),
    )


class BackupCleanup(Base):
    """Retryable deletion queue for private backup objects; survives account deletion with opaque paths only."""
    __tablename__ = "backup_cleanups"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    object_path: Mapped[str] = mapped_column(String(180), unique=True)
    object_url: Mapped[str | None] = mapped_column(String(500))
    reason: Mapped[str] = mapped_column(String(32))
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    last_error: Mapped[str | None] = mapped_column(String(200))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class CardBillReview(Base):
    """Private opt-in structured credit card statement summaries. Never shared with groups or card offers."""
    __tablename__ = "card_bill_reviews"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    owner_id: Mapped[str] = mapped_column(String(36), index=True)
    card_id: Mapped[str] = mapped_column(String(80))
    period: Mapped[str] = mapped_column(String(7))
    currency: Mapped[str] = mapped_column(String(3), default="INR")
    total_due_minor: Mapped[int | None] = mapped_column(BigInteger)
    minimum_due_minor: Mapped[int | None] = mapped_column(BigInteger)
    due_date: Mapped[str | None] = mapped_column(String(10))
    fees_minor: Mapped[int | None] = mapped_column(BigInteger)
    interest_minor: Mapped[int | None] = mapped_column(BigInteger)
    reviewed_at: Mapped[str] = mapped_column(String(40))
    updated_at: Mapped[str] = mapped_column(String(40))
    deleted: Mapped[bool] = mapped_column(Boolean, default=False)
    revision: Mapped[int] = mapped_column(Integer, default=1)
    __table_args__ = (Index("ix_card_bill_reviews_owner_period", "owner_id", "period"),)
