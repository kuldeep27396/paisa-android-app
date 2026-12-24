from fastapi import Header
from sqlalchemy.orm import Session

from .models import IdempotentAnswer


class Once:
    """Makes a write happen once: the same Idempotency-Key from the same person gets the first answer again."""

    def __init__(self, idempotency_key: str | None = Header(default=None)):
        self.key = idempotency_key[:80] if idempotency_key else None

    def earlier(self, db: Session, user_id: str, route: str) -> dict | None:
        if not self.key:
            return None
        row = db.get(IdempotentAnswer, (user_id, self.key))
        return row.body if row is not None and row.route == route else None

    def remember(self, db: Session, user_id: str, route: str, body: dict) -> dict:
        if self.key and db.get(IdempotentAnswer, (user_id, self.key)) is None:
            db.add(IdempotentAnswer(user_id=user_id, key=self.key, route=route, body=body))
        return body
