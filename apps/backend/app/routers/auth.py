import logging
import secrets
from collections.abc import Callable
from datetime import datetime, timedelta, timezone

import httpx
import jwt
from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import DbSession, commit_isolated
from ..mail import Mailer, get_mailer
from ..models import EmailVerification, LoginAttempt, PasswordReset, RefreshToken, User
from ..observability import log_event, set_user_id
from ..security import access_token, current_user, digest, find_refresh_token, hash_password, issue_refresh_token, password_matches, rate_hit, reauth_token
from ..shapes import user_out

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])
log = logging.getLogger("paisa.auth")

# Returns a Clerk session token's claims ({"sub", ...}), or raises ValueError. Tests swap in their own.
ClerkVerifier = Callable[[str], dict]
# Returns {"email", "name", "email_verified"} for a Clerk user id, or raises. Tests swap in their own.
ClerkUserLookup = Callable[[str], dict]

_jwks_clients: dict[str, jwt.PyJWKClient] = {}


def _verify_with_clerk(token: str) -> dict:
    jwks_url = get_settings().clerk_jwks_url.strip()
    if not jwks_url:
        raise ValueError("Clerk sign-in is not set up on this server.")
    client = _jwks_clients.get(jwks_url)
    if client is None:
        client = jwt.PyJWKClient(jwks_url, cache_jwk_set=True, lifespan=300)
        _jwks_clients[jwks_url] = client
    signing_key = client.get_signing_key_from_jwt(token)
    claims = jwt.decode(token, signing_key.key, algorithms=["RS256"], options={"verify_aud": False})
    issuer = jwks_url.removesuffix("/.well-known/jwks.json").rstrip("/")
    if claims.get("iss") != issuer or not claims.get("sub"):
        raise ValueError("Not a Clerk session token.")
    azp_allow = get_settings().clerk_azp_allowlist
    if azp_allow and claims.get("azp") not in azp_allow:
        raise ValueError("Token was issued for an unexpected client.")
    return claims


def _lookup_with_clerk(sub: str) -> dict:
    secret = get_settings().clerk_secret_key.strip()
    if not secret:
        raise ValueError("Clerk sign-in is not set up on this server.")
    answer = httpx.get(f"https://api.clerk.com/v1/users/{sub}", headers={"Authorization": f"Bearer {secret}"}, timeout=10)
    answer.raise_for_status()
    data = answer.json()
    addresses = data.get("email_addresses") or []
    primary = next((a for a in addresses if a.get("id") == data.get("primary_email_address_id")), addresses[0] if addresses else None)
    if primary is None or not primary.get("email_address"):
        raise ValueError("That Clerk account has no email address.")
    name = " ".join(part for part in (data.get("first_name"), data.get("last_name")) if part).strip()
    email = primary["email_address"].strip().lower()
    return {
        "email": email,
        "name": (name or data.get("username") or email.split("@")[0])[:120],
        "email_verified": (primary.get("verification") or {}).get("status") == "verified",
    }


def get_clerk_verifier() -> ClerkVerifier:
    return _verify_with_clerk


def get_clerk_user_lookup() -> ClerkUserLookup:
    return _lookup_with_clerk


class Signup(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=200)
    display_name: str = Field(min_length=1, max_length=120)
    # True when the person ticked the box accepting the terms while creating the account.
    terms_accepted: bool = False


class Login(BaseModel):
    email: str
    password: str


class ResetRequest(BaseModel):
    email: str = Field(max_length=320)


class ResetConfirm(BaseModel):
    token: str = Field(min_length=10, max_length=200)
    password: str = Field(min_length=8, max_length=200)


class VerifyConfirm(BaseModel):
    token: str = Field(min_length=10, max_length=200)


class ClerkIn(BaseModel):
    token: str
    terms_accepted: bool = False


class RefreshIn(BaseModel):
    refresh_token: str


class LogoutIn(BaseModel):
    refresh_token: str | None = None


class ReauthIn(BaseModel):
    password: str | None = None
    clerk_token: str | None = None


def session_out(db: Session, user: User) -> dict:
    return {"access_token": access_token(user.id), "refresh_token": issue_refresh_token(db, user.id), "user": user_out(user)}


@router.post("/signup")
def signup(body: Signup, db: DbSession):
    rate_hit(db, "all", "signup", get_settings().signups_per_hour, 3600)
    email = body.email.strip().lower()
    if db.query(User).filter(User.email == email).first() is not None:
        log_event(log, logging.INFO, "auth.signup.conflict")
        raise HTTPException(409, "An account with this email already exists. Sign in instead.")
    accepted = datetime.now(timezone.utc) if body.terms_accepted else None
    user = User(email=email, password_hash=hash_password(body.password), display_name=body.display_name.strip(), provider="email", terms_accepted_at=accepted)
    db.add(user)
    db.flush()
    set_user_id(user.id)
    log_event(log, logging.INFO, "auth.signup.ok", provider="email", terms_accepted=bool(accepted))
    return session_out(db, user)


def _recent_failures(db: Session, email: str) -> int:
    since = datetime.now(timezone.utc) - timedelta(minutes=get_settings().login_lock_minutes)
    return db.query(LoginAttempt).filter(LoginAttempt.email == email, LoginAttempt.created_at > since).count()


@router.post("/login")
def login(body: Login, db: DbSession):
    settings = get_settings()
    email = body.email.strip().lower()[:320]
    # Too many wrong passwords for this address: nobody gets in for a while, even with the right one.
    recent_failures = _recent_failures(db, email)
    if recent_failures >= settings.login_max_failures:
        log_event(log, logging.WARNING, "auth.login.locked", failures=recent_failures, lock_minutes=settings.login_lock_minutes)
        raise HTTPException(429, f"Too many wrong tries. Wait {settings.login_lock_minutes} minutes, or use \"Forgot password\".")
    user = db.query(User).filter(User.email == email).first()
    if user is None or not password_matches(user.password_hash, body.password):
        commit_isolated(lambda iso: iso.add(LoginAttempt(email=email)))
        log_event(log, logging.WARNING, "auth.login.failed", reason="unknown_account" if user is None else "bad_password", failures=recent_failures + 1)
        raise HTTPException(401, "Wrong email or password.")
    db.query(LoginAttempt).filter(LoginAttempt.email == email).delete()
    set_user_id(user.id)
    log_event(log, logging.INFO, "auth.login.ok", cleared_failures=recent_failures)
    return session_out(db, user)


@router.post("/password-reset", status_code=204)
def request_password_reset(body: ResetRequest, db: DbSession, mailer: Mailer | None = Depends(get_mailer)):
    """Emails a link to choose a new password. The answer is the same whether or not the address has an account."""
    settings = get_settings()
    if mailer is None:
        raise HTTPException(400, "Password reset by email is not switched on yet. Write to the address in the privacy policy for help.")
    user = db.query(User).filter(User.email == body.email.strip().lower()).first()
    if user is not None and user.email:
        hour_ago = datetime.now(timezone.utc) - timedelta(hours=1)
        if db.query(PasswordReset).filter(PasswordReset.user_id == user.id, PasswordReset.created_at > hour_ago).count() < settings.password_resets_per_hour:
            token = secrets.token_urlsafe(32)
            commit_isolated(lambda iso: iso.add(PasswordReset(user_id=user.id, token_hash=digest(token), expires_at=datetime.now(timezone.utc) + timedelta(minutes=settings.password_reset_minutes))))
            link = f"{settings.website_url.rstrip('/')}/reset-password/{token}"
            text = (
                f"Hello {user.display_name},\n\nSomeone asked to choose a new password for your Paisa account. "
                f"Open this link within {settings.password_reset_minutes} minutes to choose one:\n\n{link}\n\n"
                "If this was not you, ignore this email. Your password stays as it is.\n"
            )
            try:
                mailer(user.email, "Choose a new Paisa password", text)
            except Exception as error:
                # Said in the log only: the person gets the same answer either way.
                log_event(log, logging.ERROR, "auth.reset.mail_failed", exc_info=True, exc_type=error.__class__.__name__)
    return Response(status_code=204)


@router.post("/password-reset/confirm", status_code=204)
def confirm_password_reset(body: ResetConfirm, db: DbSession):
    row = db.query(PasswordReset).filter(PasswordReset.token_hash == digest(body.token)).one_or_none()
    user = db.get(User, row.user_id) if row is not None else None
    expired = row is not None and (row.expires_at if row.expires_at.tzinfo else row.expires_at.replace(tzinfo=timezone.utc)) <= datetime.now(timezone.utc)
    if row is None or row.used or user is None or expired:
        raise HTTPException(400, "This link has expired or was already used. Ask for a new one from the app.")
    user.password_hash = hash_password(body.password)
    row.used = True
    # Every phone signed in with the old password has to sign in again.
    db.query(RefreshToken).filter(RefreshToken.user_id == user.id).update({RefreshToken.revoked: True})
    db.query(LoginAttempt).filter(LoginAttempt.email == user.email).delete()
    return Response(status_code=204)


@router.post("/verify-email", status_code=204)
def request_email_verification(db: DbSession, user: User = Depends(current_user), mailer: Mailer | None = Depends(get_mailer)):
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
    commit_isolated(lambda iso: iso.add(EmailVerification(user_id=user.id, token_hash=digest(token), expires_at=datetime.now(timezone.utc) + timedelta(minutes=settings.email_verify_minutes))))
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
    except Exception as error:
        log_event(log, logging.ERROR, "auth.verify.mail_failed", exc_info=True, exc_type=error.__class__.__name__)
    return Response(status_code=204)


@router.post("/verify-email/confirm", status_code=204)
def confirm_email_verification(body: VerifyConfirm, db: DbSession):
    row = db.query(EmailVerification).filter(EmailVerification.token_hash == digest(body.token)).one_or_none()
    user = db.get(User, row.user_id) if row is not None else None
    expired = row is not None and (row.expires_at if row.expires_at.tzinfo else row.expires_at.replace(tzinfo=timezone.utc)) <= datetime.now(timezone.utc)
    if row is None or row.used or user is None or expired:
        raise HTTPException(400, "This link has expired or was already used. Ask for a new one from the app's Settings.")
    user.email_verified = True
    row.used = True
    return Response(status_code=204)


@router.post("/clerk")
def clerk_sign_in(body: ClerkIn, db: DbSession, verify: ClerkVerifier = Depends(get_clerk_verifier), lookup: ClerkUserLookup = Depends(get_clerk_user_lookup)):
    """Exchanges a Clerk session token for a Paisa session. Clerk proved who this is; the account is found or made here."""
    try:
        claims = verify(body.token)
    except Exception as error:
        reason = str(error)[:120] if isinstance(error, ValueError) else "token_rejected"
        log_event(log, logging.WARNING, "auth.clerk.verify_failed", exc_type=error.__class__.__name__, reason=reason)
        raise HTTPException(401, "Sign-in did not work. Try again.") from error
    sub = str(claims["sub"])
    user = db.query(User).filter(User.clerk_id == sub).first()
    created = False
    linked = False
    verified_refresh = False
    if user is None:
        try:
            profile = lookup(sub)
        except Exception as error:
            status_code = error.response.status_code if isinstance(error, httpx.HTTPStatusError) else None
            log_event(log, logging.WARNING, "auth.clerk.lookup_failed", exc_type=error.__class__.__name__, status_code=status_code)
            raise HTTPException(401, "Sign-in did not work. Try again.") from error
        email = (profile.get("email") or "").strip().lower() or None
        verified = bool(email) and bool(profile.get("email_verified"))
        existing = db.query(User).filter(User.email == email).first() if email else None
        if existing is not None:
            if existing.clerk_id is not None or not verified:
                log_event(log, logging.WARNING, "auth.clerk.conflict", reason="already_linked" if existing.clerk_id is not None else "unverified_email")
                raise HTTPException(401, "That email already has a Paisa account. Sign in with your email and password instead.")
            # The same person who first signed up another way: both ways in now lead to one account.
            existing.clerk_id = sub
            existing.email_verified = True
            user = existing
            linked = True
        else:
            rate_hit(db, "all", "signup", get_settings().signups_per_hour, 3600)
            accepted = datetime.now(timezone.utc) if body.terms_accepted else None
            user = User(email=email, clerk_id=sub, display_name=(profile.get("name") or "Friend")[:120], provider="clerk", email_verified=verified, terms_accepted_at=accepted)
            db.add(user)
            db.flush()
            created = True
    elif not user.email_verified:
        # Refresh verification only for unverified returning users; verified users stay on the fast path.
        if claims.get("email_verified"):
            user.email_verified = True
            verified_refresh = True
        else:
            try:
                profile = lookup(sub)
                profile_email = (profile.get("email") or "").strip().lower() or None
                if profile_email and profile_email == (user.email or "").lower() and profile.get("email_verified"):
                    user.email_verified = True
                    verified_refresh = True
            except Exception as error:
                # Keep sign-in working if profile refresh fails temporarily.
                log_event(log, logging.WARNING, "auth.clerk.verify_refresh_failed", exc_type=error.__class__.__name__)
    if body.terms_accepted and user.terms_accepted_at is None:
        user.terms_accepted_at = datetime.now(timezone.utc)
    set_user_id(user.id)
    log_event(log, logging.INFO, "auth.clerk.ok", created=created, linked=linked, verified_refresh=verified_refresh, email_verified=bool(user.email_verified))
    return session_out(db, user)


@router.post("/refresh")
def refresh(body: RefreshIn, db: DbSession):
    row = find_refresh_token(db, body.refresh_token)
    if row is None:
        log_event(log, logging.INFO, "auth.refresh.denied")
        raise HTTPException(401, "Sign in again to continue.")
    # Each refresh token works once: the next one replaces it.
    row.revoked = True
    set_user_id(row.user_id)
    log_event(log, logging.INFO, "auth.refresh.ok")
    return {"access_token": access_token(row.user_id), "refresh_token": issue_refresh_token(db, row.user_id)}


@router.post("/logout", status_code=204)
def logout(body: LogoutIn, db: DbSession):
    row = find_refresh_token(db, body.refresh_token) if body.refresh_token else None
    if row is not None:
        row.revoked = True
        set_user_id(row.user_id)
    log_event(log, logging.INFO, "auth.logout.ok", refresh_revoked=row is not None)
    return Response(status_code=204)


@router.post("/reauth")
def reauth(body: ReauthIn, user: User = Depends(current_user), clerk_verify: ClerkVerifier = Depends(get_clerk_verifier)):
    # A refusal here is 400, never 401: the app reads 401 as "the access token ran out".
    if body.password is not None:
        if not password_matches(user.password_hash, body.password):
            log_event(log, logging.WARNING, "auth.reauth.failed", method="password", reason="bad_password")
            raise HTTPException(400, "That password is not right.")
        method = "password"
    elif body.clerk_token is not None:
        try:
            claims = clerk_verify(body.clerk_token)
        except Exception as error:
            log_event(log, logging.WARNING, "auth.reauth.failed", method="clerk", reason="verify_failed", exc_type=error.__class__.__name__)
            raise HTTPException(400, "Could not confirm it is you. Try again.") from error
        if not user.clerk_id or str(claims.get("sub")) != user.clerk_id:
            log_event(log, logging.WARNING, "auth.reauth.failed", method="clerk", reason="account_mismatch")
            raise HTTPException(400, "That is a different account.")
        method = "clerk"
    else:
        log_event(log, logging.INFO, "auth.reauth.failed", method="none", reason="missing_proof")
        raise HTTPException(400, "Enter your password to continue.")
    log_event(log, logging.INFO, "auth.reauth.ok", method=method)
    return {"reauth_token": reauth_token(user.id)}
