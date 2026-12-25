import logging
import secrets
from collections.abc import Callable
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import get_db
from ..mail import Mailer, get_mailer
from ..models import EmailVerification, LoginAttempt, PasswordReset, RefreshToken, User
from ..security import access_token, current_user, digest, find_refresh_token, hash_password, issue_refresh_token, password_matches, rate_hit, reauth_token
from ..shapes import user_out

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])
log = logging.getLogger("paisa.auth")

# Returns Google's claims for an ID token ({"sub", "email", "name"}), or raises ValueError. Tests swap in their own.
GoogleVerifier = Callable[[str], dict]


def _verify_with_google(token: str) -> dict:
    from google.auth.transport import requests as google_requests
    from google.oauth2 import id_token

    audiences = get_settings().google_audiences
    if not audiences:
        raise ValueError("Google sign-in is not set up on this server.")
    claims = id_token.verify_oauth2_token(token, google_requests.Request(), audience=audiences)
    if not claims.get("sub"):
        raise ValueError("No account in the token.")
    return claims


def get_google_verifier() -> GoogleVerifier:
    return _verify_with_google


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


class GoogleIn(BaseModel):
    id_token: str
    terms_accepted: bool = False


class RefreshIn(BaseModel):
    refresh_token: str


class LogoutIn(BaseModel):
    refresh_token: str | None = None


class ReauthIn(BaseModel):
    password: str | None = None
    id_token: str | None = None


def session_out(db: Session, user: User) -> dict:
    return {"access_token": access_token(user.id), "refresh_token": issue_refresh_token(db, user.id), "user": user_out(user)}


@router.post("/signup")
def signup(body: Signup, db: Session = Depends(get_db)):
    rate_hit(db, "all", "signup", get_settings().signups_per_hour, 3600)
    email = body.email.strip().lower()
    if db.query(User).filter(User.email == email).first() is not None:
        raise HTTPException(409, "An account with this email already exists. Sign in instead.")
    accepted = datetime.now(timezone.utc) if body.terms_accepted else None
    user = User(email=email, password_hash=hash_password(body.password), display_name=body.display_name.strip(), provider="email", terms_accepted_at=accepted)
    db.add(user)
    db.flush()
    return session_out(db, user)


def _recent_failures(db: Session, email: str) -> int:
    since = datetime.now(timezone.utc) - timedelta(minutes=get_settings().login_lock_minutes)
    return db.query(LoginAttempt).filter(LoginAttempt.email == email, LoginAttempt.created_at > since).count()


@router.post("/login")
def login(body: Login, db: Session = Depends(get_db)):
    settings = get_settings()
    email = body.email.strip().lower()[:320]
    # Too many wrong passwords for this address: nobody gets in for a while, even with the right one.
    if _recent_failures(db, email) >= settings.login_max_failures:
        raise HTTPException(429, f"Too many wrong tries. Wait {settings.login_lock_minutes} minutes, or use \"Forgot password\".")
    user = db.query(User).filter(User.email == email).first()
    if user is None or not password_matches(user.password_hash, body.password):
        db.add(LoginAttempt(email=email))
        db.commit()  # kept even though this request ends in a refusal
        raise HTTPException(401, "Wrong email or password.")
    db.query(LoginAttempt).filter(LoginAttempt.email == email).delete()
    return session_out(db, user)


@router.post("/password-reset", status_code=204)
def request_password_reset(body: ResetRequest, db: Session = Depends(get_db), mailer: Mailer | None = Depends(get_mailer)):
    """Emails a link to choose a new password. The answer is the same whether or not the address has an account."""
    settings = get_settings()
    if mailer is None:
        raise HTTPException(400, "Password reset by email is not switched on yet. Write to the address in the privacy policy for help.")
    user = db.query(User).filter(User.email == body.email.strip().lower()).first()
    if user is not None and user.email:
        hour_ago = datetime.now(timezone.utc) - timedelta(hours=1)
        if db.query(PasswordReset).filter(PasswordReset.user_id == user.id, PasswordReset.created_at > hour_ago).count() < settings.password_resets_per_hour:
            token = secrets.token_urlsafe(32)
            db.add(PasswordReset(user_id=user.id, token_hash=digest(token), expires_at=datetime.now(timezone.utc) + timedelta(minutes=settings.password_reset_minutes)))
            db.commit()
            link = f"{settings.website_url.rstrip('/')}/reset-password/{token}"
            text = (
                f"Hello {user.display_name},\n\nSomeone asked to choose a new password for your Paisa account. "
                f"Open this link within {settings.password_reset_minutes} minutes to choose one:\n\n{link}\n\n"
                "If this was not you, ignore this email. Your password stays as it is.\n"
            )
            try:
                mailer(user.email, "Choose a new Paisa password", text)
            except Exception:
                # Said in the log only: the person gets the same answer either way.
                log.exception("Could not send a password reset email")
    return Response(status_code=204)


@router.post("/password-reset/confirm", status_code=204)
def confirm_password_reset(body: ResetConfirm, db: Session = Depends(get_db)):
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


@router.post("/google")
def google(body: GoogleIn, db: Session = Depends(get_db), verify: GoogleVerifier = Depends(get_google_verifier)):
    try:
        claims = verify(body.id_token)
    except Exception as error:
        raise HTTPException(401, "Google sign-in did not work. Try again.") from error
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
            accepted = datetime.now(timezone.utc) if body.terms_accepted else None
            user = User(email=email, google_sub=sub, display_name=(claims.get("name") or (email or "Friend").split("@")[0])[:120], provider="google", email_verified=verified, terms_accepted_at=accepted)
            db.add(user)
            db.flush()
    elif verified and not user.email_verified:
        user.email_verified = True
    if body.terms_accepted and user.terms_accepted_at is None:
        user.terms_accepted_at = datetime.now(timezone.utc)
    return session_out(db, user)


@router.post("/refresh")
def refresh(body: RefreshIn, db: Session = Depends(get_db)):
    row = find_refresh_token(db, body.refresh_token)
    if row is None:
        raise HTTPException(401, "Sign in again to continue.")
    # Each refresh token works once: the next one replaces it.
    row.revoked = True
    return {"access_token": access_token(row.user_id), "refresh_token": issue_refresh_token(db, row.user_id)}


@router.post("/logout", status_code=204)
def logout(body: LogoutIn, db: Session = Depends(get_db)):
    row = find_refresh_token(db, body.refresh_token) if body.refresh_token else None
    if row is not None:
        row.revoked = True
    return Response(status_code=204)


@router.post("/reauth")
def reauth(body: ReauthIn, user: User = Depends(current_user), verify: GoogleVerifier = Depends(get_google_verifier)):
    # A refusal here is 400, never 401: the app reads 401 as "the access token ran out".
    if body.password is not None:
        if not password_matches(user.password_hash, body.password):
            raise HTTPException(400, "That password is not right.")
    elif body.id_token is not None:
        try:
            claims = verify(body.id_token)
        except Exception as error:
            raise HTTPException(400, "Google could not confirm it is you. Try again.") from error
        if not user.google_sub or str(claims.get("sub")) != user.google_sub:
            raise HTTPException(400, "That is a different Google account.")
    else:
        raise HTTPException(400, "Enter your password to continue.")
    return {"reauth_token": reauth_token(user.id)}
