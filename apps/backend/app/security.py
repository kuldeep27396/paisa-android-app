import hashlib
import logging
import secrets
from datetime import datetime, timedelta, timezone

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from fastapi import Depends, Header, HTTPException
from sqlalchemy.orm import Session

from .config import get_settings
from .db import DbSession, commit_isolated
from .models import RateHit, RefreshToken, User
from .observability import log_event, set_user_id

_hasher = PasswordHasher()
_auth_log = logging.getLogger("paisa.auth")
ALGORITHM = "HS256"


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def password_matches(password_hash: str | None, password: str) -> bool:
    if not password_hash:
        return False
    try:
        return _hasher.verify(password_hash, password)
    except (VerificationError, Exception):
        return False


def _token(user_id: str, kind: str, minutes: int) -> str:
    moment = datetime.now(timezone.utc)
    return jwt.encode({"sub": user_id, "typ": kind, "iat": moment, "exp": moment + timedelta(minutes=minutes)}, get_settings().jwt_secret, algorithm=ALGORITHM)


def access_token(user_id: str) -> str:
    return _token(user_id, "access", get_settings().access_token_minutes)


def reauth_token(user_id: str) -> str:
    return _token(user_id, "reauth", get_settings().reauth_token_minutes)


def read_token(token: str, kind: str) -> str | None:
    """The user id inside a token of this kind, or None when it is expired, forged or of another kind."""
    try:
        claims = jwt.decode(token, get_settings().jwt_secret, algorithms=[ALGORITHM])
    except jwt.PyJWTError:
        return None
    return claims.get("sub") if claims.get("typ") == kind else None


def digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def issue_refresh_token(db: Session, user_id: str) -> str:
    token = secrets.token_urlsafe(48)
    db.add(RefreshToken(user_id=user_id, token_hash=digest(token), expires_at=datetime.now(timezone.utc) + timedelta(days=get_settings().refresh_token_days)))
    return token


def find_refresh_token(db: Session, token: str) -> RefreshToken | None:
    row = db.query(RefreshToken).filter(RefreshToken.token_hash == digest(token)).one_or_none()
    if row is None or row.revoked:
        return None
    expires = row.expires_at if row.expires_at.tzinfo else row.expires_at.replace(tzinfo=timezone.utc)
    return row if expires > datetime.now(timezone.utc) else None


def require_terms(user: User) -> None:
    """Syncing and sharing are refused until the person has accepted the terms. Their records stay on their phone meanwhile."""
    if user.terms_accepted_at is None:
        raise HTTPException(status_code=403, detail="Please read and accept the Terms to sync and share. Open Paisa and accept them, then try again.")


def rate_hit(_db: Session | None, key: str, action: str, limit: int, window_seconds: int) -> None:
    """Counts one attempt and refuses with 429 once `limit` is passed within the window.
    Commits in its own short transaction so unrelated pending writes are never committed early."""
    rate_check(_db, key, action, limit, window_seconds)
    rate_record(_db, key, action)


def rate_check(_db: Session | None, key: str, action: str, limit: int, window_seconds: int) -> None:
    """Read-only 429 check that records nothing. Use before expensive work, then call `rate_record` on success only."""
    since = datetime.now(timezone.utc) - timedelta(seconds=window_seconds)

    def _over(iso: Session) -> bool:
        count = iso.query(RateHit).filter(RateHit.key == key, RateHit.action == action, RateHit.created_at > since).count()
        return count >= limit

    if commit_isolated(_over):
        scope = "global" if key in ("all", "global") else "actor"
        log_event(_auth_log, logging.WARNING, "rate_limit.hit", action=action, scope=scope, limit=limit, window_s=window_seconds)
        raise HTTPException(status_code=429, detail="Too many tries. Wait a while and try again.")


def rate_record(_db: Session | None, key: str, action: str) -> None:
    """Records one completed attempt. Pairs with `rate_check` so failed work does not burn the daily allowance."""
    commit_isolated(lambda iso: bool(iso.add(RateHit(key=key, action=action))))


def _bearer(authorization: str | None) -> str | None:
    if not authorization or not authorization.lower().startswith("bearer "):
        return None
    return authorization[7:].strip()


def current_user(db: DbSession, authorization: str | None = Header(default=None)) -> User:
    token = _bearer(authorization)
    if not token:
        log_event(_auth_log, logging.INFO, "auth.denied", reason="missing_token")
        raise HTTPException(status_code=401, detail="Sign in again to continue.")
    user_id = read_token(token, "access")
    if not user_id:
        log_event(_auth_log, logging.INFO, "auth.denied", reason="invalid_token")
        raise HTTPException(status_code=401, detail="Sign in again to continue.")
    user = db.get(User, user_id)
    if user is None:
        log_event(_auth_log, logging.INFO, "auth.denied", reason="user_not_found")
        # The app renews its access token on exactly this answer.
        raise HTTPException(status_code=401, detail="Sign in again to continue.")
    set_user_id(user.id)
    return user


def optional_user(db: DbSession, authorization: str | None = Header(default=None)) -> User | None:
    token = _bearer(authorization)
    user_id = read_token(token, "access") if token else None
    user = db.get(User, user_id) if user_id else None
    if user is not None:
        set_user_id(user.id)
    return user
