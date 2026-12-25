"""The JSON shapes the app expects for accounts (see docs/api-contract.md)."""
from datetime import timezone

from .models import User


def user_out(user: User) -> dict:
    accepted = user.terms_accepted_at
    if accepted is not None and accepted.tzinfo is None:
        accepted = accepted.replace(tzinfo=timezone.utc)
    return {
        "id": user.id, "email": user.email, "display_name": user.display_name, "username": user.username,
        "upi_vpa": user.upi_vpa, "provider": user.provider, "email_verified": user.email_verified, "clerk_id": user.clerk_id,
        "terms_accepted_at": accepted.isoformat() if accepted else None,
    }


def friend_out(user: User) -> dict:
    """An accepted friend: the only account shape that carries a UPI ID."""
    return {"user_id": user.id, "display_name": user.display_name, "username": user.username, "upi_vpa": user.upi_vpa}


def lookup_out(user: User) -> dict:
    """What a lookup or an unanswered request may say about someone. It has no UPI ID on purpose."""
    return {"user_id": user.id, "display_name": user.display_name, "username": user.username}
