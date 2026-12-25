import hashlib
import json

from fastapi import Header, HTTPException
from sqlalchemy.orm import Session

from .models import IdempotentAnswer


def payload_hash(payload: object) -> str:
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


class Once:
    """Makes a write happen once: the same Idempotency-Key from the same person for the same route and
    payload gets the first committed answer again; reusing the key for a different action returns 409."""

    def __init__(self, idempotency_key: str | None = Header(default=None)):
        self.key = idempotency_key[:80] if idempotency_key else None

    def earlier(self, db: Session, user_id: str, route: str, payload: object = None) -> dict | None:
        if not self.key:
            return None
        row = db.get(IdempotentAnswer, (user_id, self.key))
        if row is None:
            return None
        digest = payload_hash(payload) if payload is not None else None
        if row.route != route or (digest is not None and row.request_hash is not None and row.request_hash != digest):
            raise HTTPException(409, "That request key was already used for a different action.")
        return row.body

    def remember(self, db: Session, user_id: str, route: str, body: dict, payload: object = None) -> dict:
        if self.key and db.get(IdempotentAnswer, (user_id, self.key)) is None:
            digest = payload_hash(payload) if payload is not None else None
            db.add(IdempotentAnswer(user_id=user_id, key=self.key, route=route, request_hash=digest, body=body))
        return body
