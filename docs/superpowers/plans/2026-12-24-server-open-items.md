# Server open items (rate limits, email verification, card suggestions) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the three codeable items left in `roadmap.md`'s "Open" list: a request limit in front of the AI readers, email verification, and the card-suggestions endpoint with phone wiring and privacy-policy lines.

**Architecture:** Three independent tasks, backend-first, mirroring the patterns already in `apps/backend/app/` (the sign-in lock's `LoginAttempt` table, the password reset's token table and `Mailer` injection). The phone app only gains pure functions with tests plus thin API-layer and screen wiring; the website gains one page. The contract file `docs/api-contract.md` changes together with each task (project rule).

**Tech Stack:** FastAPI + SQLAlchemy + Alembic + pytest (server), TypeScript + bun:test (phone), TanStack Start (website).

**Spec:** `roadmap.md` "Open" section; `docs/api-contract.md` (especially the "Credit card list" section's "Not built" line and the sign-in table); `AGENTS.md` project rules.

## Global Constraints

- Money and rates: percent fields are 0–100 with at most two decimals. Never a decimal money amount.
- `user` object shape changes go through `apps/backend/app/shapes.py`; never add `upi_vpa` to a lookup shape.
- A refusal the app shows to a person is written in plain words (FastAPI `detail` string, contract rule).
- Backend tests run with `cd apps/backend && .venv/bin/pytest` (create the venv with `python3 -m venv .venv && .venv/bin/pip install -e ".[dev]"` if missing). Phone rule tests: `cd apps/android && bun test` (257 passing now; must stay green). Website: `bun run test` at the repo root.
- The contract, the server and both typed API layers change together (project rule); so do the two privacy-policy copies (`apps/android/lib/paisa/privacyPolicy.ts` and `src/lib/privacy-policy.ts` — same text, change both).
- This folder may not be a git repository; if `git status` fails, treat the Commit steps as checkpoints and skip them (do not `git init` without the owner asking — the project is connected to Lovable through Git otherwise).
- No new dependencies. Everything below uses packages already installed.

---

### Task 1: A request limit in front of the AI readers

The server reads bill photos and UPI screenshots with a local model (`AI_PROVIDER=local`). Each read is expensive; a signed-in person gets a fixed number per hour, `AI_READS_PER_HOUR` (default 30). Modelled on the sign-in lock (`LoginAttempt` rows).

**Files:**
- Modify: `apps/backend/app/config.py` (one setting)
- Modify: `apps/backend/app/models.py` (one table)
- Modify: `apps/backend/app/main.py` (`tidy_up` clears old rows)
- Create: `apps/backend/migrations/versions/0003_ai_read_limit.py`
- Modify: `apps/backend/app/routers/ai.py` (the guard on the two parse routes)
- Test: `apps/backend/tests/test_limits.py`

**Interfaces:**
- Consumes: `get_settings()` from `app.config`; `current_user` dependency already on the parse routes; `Session` from `app.db.get_db`.
- Produces: `app.models.AiRead` (a table Task 2 also imports in `main.py`'s tidy list); `Settings.ai_reads_per_hour`.

- [ ] **Step 1: Write the failing test**

Create `apps/backend/tests/test_limits.py`:

```python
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
```

- [ ] **Step 2: Run it to make sure it fails**

Run: `cd apps/backend && .venv/bin/pytest tests/test_limits.py -v`
Expected: 403 or 404 on the first post? No — FAIL with `assert 200 == 200`... the posts succeed today because there is no limit; the third assertion fails with status 200 instead of 429. (`AI_PROVIDER=none` would 503, but the dependency override replaces the reader before that branch is reached.)

- [ ] **Step 3: Add the setting, model, guard and migration**

`apps/backend/app/config.py`, in `Settings` beside `max_upload_bytes`:

```python
    # Reads of bill photos and payment screenshots one signed-in person may ask for in an hour.
    ai_reads_per_hour: int = 30
```

`apps/backend/app/models.py`, after `PasswordReset`:

```python
class AiRead(Base):
    """One bill or screenshot read, kept for an hour so one person cannot wear out the local model."""
    __tablename__ = "ai_reads"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(String(36), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
```

`apps/backend/app/routers/ai.py` — add imports and the guard, and count a read before the model runs:

```python
from datetime import datetime, timedelta, timezone

from fastapi.responses import Response  # noqa: F401  (used by Task 3)
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import AiRead, User


def _count_read(db: Session, user: User) -> None:
    """One read costs the local model real time; each person gets AI_READS_PER_HOUR an hour."""
    settings = get_settings()
    since = datetime.now(timezone.utc) - timedelta(hours=1)
    if db.query(AiRead).filter(AiRead.user_id == user.id, AiRead.created_at > since).count() >= settings.ai_reads_per_hour:
        raise HTTPException(429, "You have read a lot of photos this hour. Wait a while, or type it in by hand.")
    db.add(AiRead(user_id=user.id))
    db.commit()
```

Then change the two routes:

```python
@router.post("/ai/parse-receipt")
async def parse_receipt(image: UploadFile = File(...), group_id: str = Form(default=""), user: User = Depends(current_user), reader: Reader = Depends(get_reader), db: Session = Depends(get_db)):
    """Returns a draft for the person to check. Nothing is saved here, and the photo is dropped when this returns."""
    _count_read(db, user)
    return receipt_draft(reader(RECEIPT_PROMPT, await _picture(image)), group_id or None)


@router.post("/ai/parse-upi-screenshot")
async def parse_upi_screenshot(image: UploadFile = File(...), user: User = Depends(current_user), reader: Reader = Depends(get_reader), db: Session = Depends(get_db)):
    _count_read(db, user)
    return screenshot_reading(reader(SCREENSHOT_PROMPT, await _picture(image)))
```

`apps/backend/app/main.py` — extend the import line of models and add one line to `tidy_up`:

```python
from .models import AiRead, Counter, IdempotentAnswer, LoginAttempt, PasswordReset, RefreshToken
```

```python
        db.query(AiRead).filter(AiRead.created_at < moment - timedelta(days=1)).delete()
```

Create `apps/backend/migrations/versions/0003_ai_read_limit.py`:

```python
"""a request limit in front of the AI readers

Revision ID: 0003
Revises: 0002
"""
from alembic import op
import sqlalchemy as sa


revision = '0003'
down_revision = '0002'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table('ai_reads',
    sa.Column('id', sa.String(length=36), nullable=False),
    sa.Column('user_id', sa.String(length=36), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_ai_reads_user_id'), 'ai_reads', ['user_id'], unique=False)


def downgrade() -> None:
    op.drop_index(op.f('ix_ai_reads_user_id'), table_name='ai_reads')
    op.drop_table('ai_reads')
```

- [ ] **Step 4: Run the tests**

Run: `cd apps/backend && .venv/bin/pytest tests/test_limits.py -v` — 2 pass.
Then: `.venv/bin/pytest -q` — all 62 (60 + 2) pass. And `cd apps/android && bun test` still passes (the app shows a `429`'s `detail` like a `400`'s, per the contract; no app change needed).

- [ ] **Step 5: Commit**

```bash
git add apps/backend
git commit -m "feat(backend): limit AI photo reads per person per hour"
```

---

### Task 2: Email verification

Password sign-ups get a boolean on their account that an emailed one-time link flips. The flow is a direct copy of the password-reset flow (table, settings, `Mailer` injection, website page); sign-in itself is not blocked by an unconfirmed email.

**Files:**
- Modify: `apps/backend/app/config.py` (two settings)
- Modify: `apps/backend/app/models.py` (`User.email_verified`, `EmailVerification`)
- Create: `apps/backend/migrations/versions/0004_email_verification.py`
- Modify: `apps/backend/app/shapes.py` (`user_out` gains `email_verified`)
- Modify: `apps/backend/app/routers/auth.py` (two routes; Google sign-in sets the flag)
- Modify: `apps/backend/app/main.py` (tidy imports + one delete)
- Test: `apps/backend/tests/test_verify.py`
- Modify: `docs/api-contract.md` (**v4** rows)
- Modify: `src/services/api.ts` (`verifyEmail`)
- Create: `src/routes/verify-email.$token.tsx`
- Modify: `apps/android/services/types.ts` (`ApiUser.emailVerified`, `Api.requestEmailVerification`)
- Modify: `apps/android/services/api.ts` (`WireUser`, `user()`, `requestEmailVerification`)
- Modify: `apps/android/services/mock.ts` (field + no-op method)
- Modify: `apps/android/app/(tabs)/settings.tsx` (one row)

**Interfaces:**
- Consumes: `get_mailer`, `digest`, `hash_password` patterns from Task's neighbours in `auth.py`; `Mailer` from `app/mail.py`; `LegalPage` from `@/components/LegalPage` (website).
- Produces: `POST /api/v1/auth/verify-email` (signed in, `204`; `400` while email is not set up; `429` over `email_verifies_per_hour`) and `POST /api/v1/auth/verify-email/confirm` (`{ token }` → `204`; `400` when expired or used, same wording family as password reset). `user` JSON gains `email_verified` (boolean). Phone: `Api.requestEmailVerification(): Promise<void>`; website: `api.verifyEmail(token): Promise<"done" | "expired" | "no-server">`.

- [ ] **Step 1: Write the failing test**

Create `apps/backend/tests/test_verify.py`:

```python
"""Email addresses can be confirmed with an emailed link."""
import re

from app.mail import get_mailer
from app.main import app


def test_email_verification_flow(client):
    sent = []
    app.dependency_overrides[get_mailer] = lambda: lambda to, subject, text: sent.append(text)
    from tests.conftest import Phone
    dana = Phone(client, "dana@example.com", "Dana")
    assert dana.user["email_verified"] is False
    assert client.post("/api/v1/auth/verify-email", headers=dana.headers).status_code == 204
    token = re.search(r"/verify-email/(\S+)", sent[0]).group(1)
    assert client.post("/api/v1/auth/verify-email/confirm", json={"token": token}).status_code == 204
    assert dana.get("/api/v1/users/me").json()["email_verified"] is True
    # The link works once.
    assert client.post("/api/v1/auth/verify-email/confirm", json={"token": token}).status_code == 400


def test_verify_email_says_so_when_email_is_not_set_up(client, asha):
    # conftest leaves get_mailer unset, which on this server means no SMTP: the route must say so plainly, not 500.
    answer = client.post("/api/v1/auth/verify-email", headers=asha.headers)
    assert answer.status_code == 400
    assert "email" in answer.json()["detail"].lower()


def test_verify_email_confirm_refuses_a_made_up_token(client):
    answer = client.post("/api/v1/auth/verify-email/confirm", json={"token": "nonsense-token-value"})
    assert answer.status_code == 400
```

- [ ] **Step 2: Run it to make sure it fails**

Run: `cd apps/backend && .venv/bin/pytest tests/test_verify.py -v`
Expected: FAIL — the first test cannot see `email_verified` on the sign-up answer (`KeyError`), and the `verify-email` routes are 404/405.

- [ ] **Step 3: Implement the server side**

`apps/backend/app/config.py`, beside the password-reset settings:

```python
    # "Confirm your email" links, sent through the same SMTP settings as password reset.
    email_verify_minutes: int = 1440
    email_verifies_per_hour: int = 3
```

`apps/backend/app/models.py`: on `User`, after `provider`:

```python
    # True once the person opened the link in a confirmation email. Google sign-in sets it on the spot.
    email_verified: Mapped[bool] = mapped_column(Boolean, default=False)
```

and after `PasswordReset`:

```python
class EmailVerification(Base):
    """A link sent by email to confirm the address on the account. Same shape and rules as a password reset."""
    __tablename__ = "email_verifications"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
```

`apps/backend/app/shapes.py`:

```python
def user_out(user: User) -> dict:
    return {"id": user.id, "email": user.email, "display_name": user.display_name, "username": user.username, "upi_vpa": user.upi_vpa, "provider": user.provider, "email_verified": user.email_verified}
```

`apps/backend/app/routers/auth.py`: import `EmailVerification` from `..models`, add the body model and two routes (after `confirm_password_reset`):

```python
class VerifyConfirm(BaseModel):
    token: str = Field(min_length=10, max_length=200)


@router.post("/verify-email", status_code=204)
def request_email_verification(user: User = Depends(current_user), db: Session = Depends(get_db), mailer: Mailer | None = Depends(get_mailer)):
    """Emails a link that confirms the address on the account. Quiet 204 when it is already confirmed."""
    settings = get_settings()
    if mailer is None:
        raise HTTPException(400, "Email is not switched on this server yet.")
    if user.email_verified or not user.email:
        return Response(status_code=204)
    hour_ago = datetime.now(timezone.utc) - timedelta(hours=1)
    if db.query(EmailVerification).filter(EmailVerification.user_id == user.id, EmailVerification.created_at > hour_ago).count() >= settings.email_verifies_per_hour:
        raise HTTPException(429, "Too many tries. Wait an hour and ask again.")
    token = secrets.token_urlsafe(32)
    db.add(EmailVerification(user_id=user.id, token_hash=digest(token), expires_at=datetime.now(timezone.utc) + timedelta(minutes=settings.email_verify_minutes)))
    db.commit()
    link = f"{settings.website_url.rstrip('/')}/verify-email/{token}"
    minutes = settings.email_verify_minutes
    wait = f"{minutes // 60} hours" if minutes >= 60 else f"{minutes} minutes"
    text = (
        f"Hello {user.display_name},\n\nConfirm this is your Paisa email address by opening this link "
        f"within {wait}:\n\n{link}\n\n"
        "If this was not you, ignore this email.\n"
    )
    try:
        mailer(user.email, "Confirm your Paisa email", text)
    except Exception:
        log.exception("Could not send an email verification")
    return Response(status_code=204)


@router.post("/verify-email/confirm", status_code=204)
def confirm_email_verification(body: VerifyConfirm, db: Session = Depends(get_db)):
    row = db.query(EmailVerification).filter(EmailVerification.token_hash == digest(body.token)).one_or_none()
    user = db.get(User, row.user_id) if row is not None else None
    expired = row is not None and (row.expires_at if row.expires_at.tzinfo else row.expires_at.replace(tzinfo=timezone.utc)) <= datetime.now(timezone.utc)
    if row is None or row.used or user is None or expired:
        raise HTTPException(400, "This link has expired or was already used. Ask for a new one from the app's Settings.")
    user.email_verified = True
    row.used = True
    return Response(status_code=204)
```

In the same file's `google()` route, mark the address confirmed when Google already did. Replace the body from `sub, email = ...` through the end of the create/merge block with:

```python
    sub, email = str(claims["sub"]), (claims.get("email") or "").strip().lower() or None
    verified = bool(email) and bool(claims.get("email_verified", True))
    user = db.query(User).filter(User.google_sub == sub).first()
    if user is None:
        if email and claims.get("email_verified", True):
            # the same person who first signed up with a password: both ways in now lead to one account
            user = db.query(User).filter(User.email == email).first()
            if user is not None:
                user.google_sub = sub
                user.email_verified = True
        if user is None:
            user = User(email=email, google_sub=sub, display_name=(claims.get("name") or (email or "Friend").split("@")[0])[:120], provider="google", email_verified=verified)
            db.add(user)
            db.flush()
    elif verified and not user.email_verified:
        user.email_verified = True
```

Add migration `0006_google_email_verified.py` (down_revision `0005`) that runs `UPDATE users SET email_verified = true WHERE provider = 'google' AND email IS NOT NULL` (`downgrade` is `pass`) so already-created Google accounts are repaired without waiting for their next sign-in. Regression tests: signing in twice with the same `sub` repairs a false flag; an explicit `email_verified: false` claim neither merges into a password account nor sets the flag.

`apps/backend/app/main.py`: extend the models import with `EmailVerification` and add to `tidy_up`:

```python
        db.query(EmailVerification).filter(EmailVerification.expires_at < moment).delete()
```

Create `apps/backend/migrations/versions/0004_email_verification.py`:

```python
"""email verification

Revision ID: 0004
Revises: 0003
"""
from alembic import op
import sqlalchemy as sa


revision = '0004'
down_revision = '0003'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('users', sa.Column('email_verified', sa.Boolean(), nullable=False, server_default=sa.false()))
    op.create_table('email_verifications',
    sa.Column('id', sa.String(length=36), nullable=False),
    sa.Column('user_id', sa.String(length=36), nullable=False),
    sa.Column('token_hash', sa.String(length=64), nullable=False),
    sa.Column('expires_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('used', sa.Boolean(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('token_hash')
    )
    op.create_index(op.f('ix_email_verifications_user_id'), 'email_verifications', ['user_id'], unique=False)


def downgrade() -> None:
    op.drop_index(op.f('ix_email_verifications_user_id'), table_name='email_verifications')
    op.drop_table('email_verifications')
    op.drop_column('users', 'email_verified')
```

Verify on PostgreSQL too, not only SQLite: `cd apps/backend && DATABASE_URL=postgresql://paisa:paisa@localhost:5432/paisa .venv/bin/alembic upgrade head --sql` must show `DEFAULT false` (the server has `migrations/env.py` offline-mode support for this check; no server needed).

- [ ] **Step 4: Run the server tests**

Run: `cd apps/backend && .venv/bin/pytest tests/test_verify.py -v` — 3 pass. Then `.venv/bin/pytest -q` — all green (existing sign-up/login tests now get `email_verified` in the `user` answer; if any assert an exact dict, add the field there).

- [ ] **Step 5: Update the contract**

In `docs/api-contract.md`:

1. In the Sign-in table, after the password-reset row:

```markdown
| **v4** `POST /api/v1/auth/verify-email` (signed in) | — | `204` (also when already confirmed). `400` with `detail` while the server has no email set up; `429` over the hourly limit |
| **v4** `POST /api/v1/auth/verify-email/confirm` (called by the website's `/verify-email/<token>` page) | `token` | `204`; `400` when the link is expired or used |
```

2. In the `user` shape line (line 38), append: `, email_verified` and start a "**v4 (…):**" sentence after line 36: "`email_verified` is true once the person opened the link in a confirmation email; Google sign-in confirms its address on the spot. A false value never blocks sign-in."

- [ ] **Step 6: The website page**

`src/services/api.ts` — after `resetPassword`, add:

```ts
export type VerifyOutcome = "done" | "expired" | "no-server";

  /** Confirms an email address from the link in a verification email. */
  async verifyEmail(token: string): Promise<VerifyOutcome> {
    if (USE_MOCK_API) return "no-server";
    const response = await fetch(`${API_BASE_URL}/api/v1/auth/verify-email/confirm`, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    });
    if (response.status === 400) return "expired";
    if (!response.ok) throw new Error(`Request failed with ${response.status}`);
    return "done";
  },
```

Create `src/routes/verify-email.$token.tsx`:

```tsx
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { LegalPage } from "@/components/LegalPage";
import { APP_NAME, CONTACT_EMAIL } from "@/lib/site";
import { api, type VerifyOutcome } from "@/services/api";

const title = "Confirm your Paisa email";
const description = "Confirm the email address on your Paisa account from the link we emailed you.";

export const Route = createFileRoute("/verify-email/$token")({
  head: () => ({
    meta: [
      { title },
      { name: "description", content: description },
      { name: "robots", content: "noindex" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: VerifyEmail,
});

function VerifyEmail() {
  const { token } = Route.useParams();
  const [status, setStatus] = useState<VerifyOutcome | "sending" | "failed">("sending");
  useEffect(() => {
    let current = true;
    api.verifyEmail(token).then(
      (outcome) => current && setStatus(outcome),
      () => current && setStatus("failed"),
    );
    return () => {
      current = false;
    };
  }, [token]);

  return (
    <LegalPage title="Confirm your email">
      {status === "done" ? (
        <p role="status" className="rounded-lg bg-secondary px-4 py-3 text-base leading-7 text-foreground">
          Your email address is confirmed. You can close this page and go back to {APP_NAME}.
        </p>
      ) : status === "expired" ? (
        <p role="alert" className="rounded-lg bg-secondary px-4 py-3 text-base leading-7 text-foreground">
          This link has expired or was already used. Open {APP_NAME}, go to Settings and tap "Confirm your email" again for a new one.
        </p>
      ) : status === "no-server" ? (
        <p role="alert" className="rounded-lg bg-secondary px-4 py-3 text-base leading-7 text-foreground">
          Email cannot be confirmed here yet. Write to {CONTACT_EMAIL} for help.
        </p>
      ) : (
        <p className="text-base leading-7 text-foreground">{status === "failed" ? "The email could not be confirmed. Try the link again in a moment." : "One moment…"}</p>
      )}
    </LegalPage>
  );
}
```

Check: `bun run lint && bun run build` at the root (the route file name `verify-email.$token.tsx` must land in the tanstack router tree the same way `reset-password.$token.tsx` does — the router plugin picks it up on the next dev/build).

- [ ] **Step 7: The phone app**

`apps/android/services/types.ts`: on `ApiUser` add `/** True once the address was confirmed with an emailed link. Absent on servers older than v4 of the contract. */ emailVerified?: boolean;` and on `Api` after `requestPasswordReset`:

```ts
  /** Emails a link that confirms my address. 400 when the server has no email set up. */
  requestEmailVerification(): Promise<void>;
```

`apps/android/services/api.ts`: add `email_verified?: boolean` to the `WireUser` interface (the interface above `user()` near line 131); extend the mapper:

```ts
const user = (w: WireUser): ApiUser => ({ id: w.id, email: w.email, displayName: w.display_name, username: w.username, upiVpa: w.upi_vpa, provider: w.provider, emailVerified: w.email_verified });
```

and in `realApi` after `requestPasswordReset`:

```ts
  requestEmailVerification: () => request("POST", "/api/v1/auth/verify-email"),
```

`apps/android/services/mock.ts`: add `emailVerified: true` to the `ApiUser` it returns from sign-in (search `provider:`), and add `async requestEmailVerification() {},` to the mock Api object.

`apps/android/app/(tabs)/settings.tsx`: inside the signed-in block (the `{session ? (` area, right after the profile `ListRow` around line 122–136), add:

```tsx
      {session && session.user.provider === "email" && session.user.emailVerified === false ? (
        <ListRow title="Confirm your email" detail="Get a link by email" chevron onPress={confirmEmail} />
      ) : null}
```

with, beside the file's other handlers:

```ts
  const confirmEmail = async () => {
    try {
      await api.requestEmailVerification();
      toast.show({ message: "Link sent. Open your email to confirm.", symbol: "checkmark" });
    } catch (e) {
      toast.show({ message: messageOf(e), symbol: "exclamationmark.triangle" });
    }
  };
```

(Imports `ListRow`, `toast` and `messageOf` already exist in this file.)

The website confirms the address, so the cached session must be refreshed or the row outlives the confirmation. In the same screen, add (using the existing `useSession` module and `api`):

```ts
  const refreshSessionUser = useCallback(() => {
    if (!getSession()) return;
    api.getMe().then(updateSessionUser).catch(() => {});
  }, []);
  useFocusEffect(refreshSessionUser);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => state === "active" && refreshSessionUser());
    return () => sub.remove();
  }, [refreshSessionUser]);
```

(`getSession` and `updateSessionUser` come from `@/lib/session`; `useFocusEffect` from `expo-router`; `AppState`, `useCallback`, `useEffect` from React Native/React.)

Check: `cd apps/android && bun run typecheck && bun test` — typecheck passes, 255 tests stay green (no rule changed).

- [ ] **Step 8: Commit**

```bash
git add apps/backend apps/android/services apps/android/app src docs/api-contract.md
git commit -m "feat: email verification through an emailed link (contract v4)"
```

---

### Task 3: Card suggestions (`POST /api/v1/card-offers/suggestions`)

A card the person types in by hand can be offered to the shared list. The server stores the suggestion; the phone sends name, bank and rates only, once per card, fire-and-forget; the privacy policy (both copies) and the Play Data-safety answers gain one line each.

**Files:**
- Modify: `apps/backend/app/config.py` (`card_suggestions_per_day`, default 20)
- Modify: `apps/backend/app/models.py` (`CardSuggestion`)
- Create: `apps/backend/migrations/versions/0005_card_suggestions.py`
- Modify: `apps/backend/app/routers/ai.py` (the route; cards already live here)
- Test: `apps/backend/tests/test_suggestions.py`
- Create: `apps/android/lib/paisa/cards/suggestions.ts`
- Test: `apps/android/lib/paisa/cards/__tests__/suggestions.test.ts`
- Modify: `apps/android/lib/paisa/db.ts` (`AppSettings.cardSuggestionsSent?`)
- Modify: `apps/android/services/types.ts`, `apps/android/services/api.ts`, `apps/android/services/mock.ts` (`Api.suggestCardOffer`)
- Modify: `apps/android/app/cards.tsx` (send on save)
- Modify: `apps/android/lib/paisa/privacyPolicy.ts` and `src/lib/privacy-policy.ts` (one paragraph in the "Credit cards" section, same words in both)
- Modify: `docs/api-contract.md` (mark the endpoint built)
- Modify: `play-store/form-answers.md` (Data safety)

**Interfaces:**
- Consumes: `cardFromForm`, `OWN_WHERE` from `apps/android/lib/paisa/cards/custom.ts`; `svc.updateSettings` used in `apps/android/app/cards.tsx`; backend `current_user`, `get_settings`.
- Produces: server route `POST /api/v1/card-offers/suggestions` → `204`, `422` bad input, `429` over the daily limit. Phone: `suggestionForCard(card: CardOffer, listedIds: readonly string[], sentIds: readonly string[]): CardSuggestion | null` and `Api.suggestCardOffer(suggestion: CardSuggestion): Promise<void>`; `CardSuggestion` is `{ bank: string; name: string; basePercent: number; percents: Partial<Record<SpendKind, number>> }`.

- [ ] **Step 1: Write the failing server test**

Create `apps/backend/tests/test_suggestions.py`:

```python
"""A card the person typed in can be offered to the shared list."""
import pytest
from sqlalchemy import select

from app.config import Settings
from app.db import SessionLocal
from app.models import CardSuggestion
from app.routers import ai as routers_ai

BODY = {"bank": "HDFC", "name": "Millennia", "base_percent": 1.0, "percents": {"shopping": 5.0, "nonsense": 3, "dining": 1.0}}


def test_suggestion_is_stored_cleaned(client, asha):
    assert asha.post("/api/v1/card-offers/suggestions", json=dict(BODY, idempotency_key="s1")).status_code == 204
    with SessionLocal() as db:
        row = db.scalar(select(CardSuggestion))
    # Unknown kinds and a rate equal to the base are dropped; text fields are trimmed.
    assert row.percents == {"shopping": 5.0}
    assert row.base_percent == 1.0


def test_suggestion_needs_a_name_and_a_real_rate(client, asha):
    bad = asha.post("/api/v1/card-offers/suggestions", json={"bank": "", "name": "", "base_percent": 140, "percents": {}})
    assert bad.status_code == 422


def test_suggestions_are_limited_per_day(client, asha, monkeypatch):
    monkeypatch.setattr(routers_ai, "get_settings", lambda: Settings(card_suggestions_per_day=1))
    assert asha.post("/api/v1/card-offers/suggestions", json=dict(BODY, idempotency_key="s2")).status_code == 204
    blocked = asha.post("/api/v1/card-offers/suggestions", json=dict(BODY, idempotency_key="s3"))
    assert blocked.status_code == 429


def test_suggestions_need_sign_in(client):
    answer = client.post("/api/v1/card-offers/suggestions", json=BODY, headers={"Idempotency-Key": "s4"})
    assert answer.status_code == 401
```

- [ ] **Step 2: Run it to make sure it fails**

Run: `cd apps/backend && .venv/bin/pytest tests/test_suggestions.py -v`
Expected: FAIL — the route is 404/405.

- [ ] **Step 3: Implement the server side**

`apps/backend/app/config.py`:

```python
    # Cards a person may offer to the shared list in a day.
    card_suggestions_per_day: int = 20
```

`apps/backend/app/models.py`, after `AiRead`:

```python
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
```

(`Float` must be added to the sqlalchemy import in models.py.)

`apps/backend/app/routers/ai.py` — imports and the route (after `card_offers`):

```python
from pydantic import BaseModel, Field

from ..models import CardSuggestion

SPEND_KIND_KEYS = {"dining", "groceries", "transport", "bills", "shopping", "entertainment", "travel", "other"}


class CardSuggestionIn(BaseModel):
    bank: str = Field(min_length=1, max_length=80)
    name: str = Field(min_length=1, max_length=120)
    base_percent: float = Field(ge=0, le=100)
    percents: dict[str, float] = {}


@router.post("/card-offers/suggestions", status_code=204)
def suggest_card_offer(body: CardSuggestionIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Keeps an offered card for review. Name and rates only: a card number does not exist in the app."""
    day_ago = datetime.now(timezone.utc) - timedelta(days=1)
    if db.query(CardSuggestion).filter(CardSuggestion.user_id == user.id, CardSuggestion.created_at > day_ago).count() >= get_settings().card_suggestions_per_day:
        raise HTTPException(429, "That is a lot of cards for one day. Try again tomorrow.")
    bank, name = body.bank.strip(), body.name.strip()
    if not bank or not name:
        raise HTTPException(422, "Type the card's name and its bank.")
    base = round(body.base_percent, 2)
    percents = {kind: round(value, 2) for kind, value in body.percents.items() if kind in SPEND_KIND_KEYS and 0 <= value <= 100 and round(value, 2) != base}
    db.add(CardSuggestion(user_id=user.id, bank=bank, name=name, base_percent=base, percents=percents))
    db.commit()
    return Response(status_code=204)
```

Note: the route intentionally does not use the idempotency table — two identical suggestions are harmless duplicates for review; the phone sends each card once (see Step 6).

Create `apps/backend/migrations/versions/0005_card_suggestions.py`:

```python
"""card suggestions

Revision ID: 0005
Revises: 0004
"""
from alembic import op
import sqlalchemy as sa


revision = '0005'
down_revision = '0004'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table('card_suggestions',
    sa.Column('id', sa.String(length=36), nullable=False),
    sa.Column('user_id', sa.String(length=36), nullable=False),
    sa.Column('bank', sa.String(length=80), nullable=False),
    sa.Column('name', sa.String(length=120), nullable=False),
    sa.Column('base_percent', sa.Float(), nullable=False),
    sa.Column('percents', sa.JSON(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_card_suggestions_user_id'), 'card_suggestions', ['user_id'], unique=False)


def downgrade() -> None:
    op.drop_index(op.f('ix_card_suggestions_user_id'), table_name='card_suggestions')
    op.drop_table('card_suggestions')
```

`apps/backend/app/main.py`: `tidy_up` needs nothing — suggestions stay until reviewed.

- [ ] **Step 4: Run the server tests**

Run: `.venv/bin/pytest tests/test_suggestions.py -v` — 4 pass; then `.venv/bin/pytest -q` — all green.

- [ ] **Step 5: The phone's pure rule + its test**

Create `apps/android/lib/paisa/cards/suggestions.ts`:

```ts
import type { CardOffer, SpendKind } from './catalog';
import { OWN_WHERE } from './custom';

/** The shared-list entry offered for a card: name, bank and rates. Never anything else (a card number never exists here). */
export interface CardSuggestion {
  bank: string;
  name: string;
  basePercent: number;
  percents: Partial<Record<SpendKind, number>>;
}

/**
 * What to send for a saved card, or null: a card from the shared list stays on the listed text even when the person
 * only edited it, a card with no bank named tells the shared list nothing new, and a card already offered is not
 * offered again on each edit.
 */
export function suggestionForCard(card: CardOffer, listedIds: readonly string[], sentIds: readonly string[]): CardSuggestion | null {
  if (listedIds.includes(card.id) || card.where !== OWN_WHERE || card.bank === 'Your card' || sentIds.includes(card.id)) return null;
  return { bank: card.bank, name: card.name, basePercent: card.basePercent, percents: card.percents };
}
```

Create `apps/android/lib/paisa/cards/__tests__/suggestions.test.ts`:

```ts
import { describe, expect, test } from 'bun:test';

import type { CardOffer } from '../catalog';
import { cardFromForm, formFromCard, OWN_WHERE } from '../custom';
import { suggestionForCard } from '../suggestions';

const mine: CardOffer = { id: 'own-1', bank: 'HDFC', name: 'Millennia', basePercent: 1, percents: { shopping: 5 }, where: OWN_WHERE };
const listed: CardOffer = { id: 'hdfc-millennia', bank: 'HDFC', name: 'Millennia', basePercent: 1, percents: {}, where: 'Listed card condition' };
const namelessBank: CardOffer = { ...mine, bank: 'Your card' };
// The real save path: cardFromForm stamps OWN_WHERE even on a listed card saved under its listed id.
const editedListed = cardFromForm(formFromCard(listed), listed.id);

describe('suggestionForCard', () => {
  test('a card the person typed in is offered to the shared list', () => {
    expect(suggestionForCard(mine, ['hdfc-millennia'], [])).toEqual({ bank: 'HDFC', name: 'Millennia', basePercent: 1, percents: { shopping: 5 } });
  });

  test('a listed card, a card with no bank and a card already sent are not offered', () => {
    expect(editedListed.where).toBe(OWN_WHERE);
    expect(suggestionForCard(editedListed, ['hdfc-millennia'], [])).toBeNull();
    expect(suggestionForCard(listed, ['hdfc-millennia'], [])).toBeNull();
    expect(suggestionForCard(namelessBank, [], [])).toBeNull();
    expect(suggestionForCard(mine, [], ['own-1'])).toBeNull();
  });
});
```

Run: `cd apps/android && bun test lib/paisa/cards/__tests__/suggestions.test.ts` — 2 pass; `bun test` — 257 green.

- [ ] **Step 6: Wire the phone**

`apps/android/lib/paisa/db.ts`, in `AppSettings` after `ownCards?`:

```ts
  /** Ids of own cards already offered to the shared card list, so an edit does not offer them again. */
  cardSuggestionsSent?: string[];
```

`apps/android/services/types.ts`: import the type (`import type { CardSuggestion } from "@/lib/paisa/cards/suggestions";`), and on `Api` after `listCardOffers`:

```ts
  /** Offers a card the person typed in to the shared list. Name, bank and rates only. */
  suggestCardOffer(suggestion: CardSuggestion): Promise<void>;
```

`apps/android/services/api.ts`, in `realApi` after `listCardOffers`:

```ts
  suggestCardOffer: (suggestion) =>
    request("POST", "/api/v1/card-offers/suggestions", { body: { bank: suggestion.bank, name: suggestion.name, base_percent: suggestion.basePercent, percents: suggestion.percents } }),
```

`apps/android/services/mock.ts`: add `async suggestCardOffer() {},` to the mock Api object.

`apps/android/app/cards.tsx`, in `save()` (around line 62): after `const card = cardFromForm(...)` compute the suggestion from current settings, and after the `act(...)` send it fire-and-forget and remember it when the server took it:

```ts
      const suggestion = suggestionForCard(card, listed.map((c) => c.id), db.settings.cardSuggestionsSent ?? []);
      act((current) => svc.updateSettings(current, saveOwnCard(current.settings, card)));
      if (suggestion && session && !USE_MOCK_API) {
        api.suggestCardOffer(suggestion).then(
          () => act((current) => svc.updateSettings(current, { cardSuggestionsSent: [...(current.settings.cardSuggestionsSent ?? []), card.id] })),
          () => {},
        );
      }
```

Add the imports: `import { suggestionForCard } from "@/lib/paisa/cards/suggestions";`, `import { USE_MOCK_API } from "@/services/api";`, `import { useSession } from "@/lib/session";`, and `const session = useSession();` in the screen body. The `session && !USE_MOCK_API` guard keeps a signed-out save out of the 401 path and stops demo mode marking a card as sent.

- [ ] **Step 7: Privacy policy, contract, store answers, roadmap**

In **both** `apps/android/lib/paisa/privacyPolicy.ts` and `src/lib/privacy-policy.ts`, in the "Credit cards" section (after the paragraph starting "You can tick which credit cards you have…"), add one paragraph (same words in both files):

```
"If you add a card that the shared list does not have, Paisa may send its name, bank and reward rates to the server, so the shared list can grow. Nothing else goes with it, and Paisa never sends a card number, expiry date, CVV or PIN."
```

In `docs/api-contract.md`, replace the "Not built:" line (line 168) in the Credit card list section with:

```markdown
- **v4:** `POST /api/v1/card-offers/suggestions` taking `{ bank, name, base_percent, percents }`; signed in, `204`. The phone offers a card the person typed in, once per card, with name and rates only. Rates are cleaned on the server (unknown kinds and rates equal to the base are dropped); `429` over the per-day limit. Suggestions wait for a person's review before they join the list.
```

In `play-store/form-answers.md`, find the Data safety table and, beside the row that says card names and rates "stay on the phone", adjust that answer to: card names the person ticks stay on the phone; the name, bank and rates of a card the person adds may be offered to the shared card list (the new privacy-policy line covers this). Add this row to the table (after the Photos row):

```
| App activity → Other user-generated content | The name, bank and reward rates of a card you add yourself, offered to the shared list | Optional (only when signed in and only for a card you add) |
```

Keep the "Financial info" rows as they are — a card name is not financial data in Google's taxonomy — and note that in the answer's reasoning line if one exists there.

In `roadmap.md`, remove the "Send cards people add themselves…" bullet from "Open", and update the "Server:" bullet to drop "a general request limit in front of it; email verification". (Run this step last, after the checks below pass.)

- [ ] **Step 8: Final checks and commit**

```bash
cd apps/backend && .venv/bin/pytest -q        # 60 + 2 + 3 + 4 = 69 pass
cd apps/android && bun test                    # 257 pass
cd apps/android && bun run typecheck
cd ../.. && bun run test && bun run lint       # website
```

```bash
git add apps docs roadmap.md play-store src
git commit -m "feat: offer hand-typed cards to the shared card list (contract v4)"
```

---

## Self-review notes

- Spec coverage: `roadmap.md` "Open" – server local-model try-out stays in the roadmap (needs real bill photos and Ollama — owner-dependent); card-rate verification stays (needs research, not code); Hindi lines stay (needs a Hindi reader). Everything else codeable is in Tasks 1–3. Owner-blocked items were excluded on purpose.
- Types: `CardSuggestion` (phone) mirrors `CardSuggestionIn` (server) field-for-field; `VerifyOutcome`/`ResetOutcome` naming on the website matches; `email_verified` (wire) ↔ `emailVerified` (app) map at one line in `services/api.ts`.
- Task 2's phone row reads `emailVerified === false` so a server older than contract v4 never shows the row.
