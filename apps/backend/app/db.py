from collections.abc import Callable, Iterator
from typing import Annotated, TypeVar

from fastapi import Depends
from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from .config import get_settings

T = TypeVar("T")


class Base(DeclarativeBase):
    pass


def make_engine(url: str):
    if url.startswith("sqlite"):
        engine = create_engine(url, connect_args={"check_same_thread": False})

        @event.listens_for(engine, "connect")
        def _pragmas(connection, _record):  # pragma: no cover - driver hook
            connection.execute("PRAGMA foreign_keys=ON")

        return engine
    return create_engine(url, pool_pre_ping=True)


engine = make_engine(get_settings().database_url)
SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)


def get_db() -> Iterator[Session]:
    """One transaction per request: committed after the handler returns and before response headers are sent."""
    db = SessionLocal()
    try:
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


# Function scope ensures db.commit() completes before FastAPI sends a 2xx response to the client.
DbSession = Annotated[Session, Depends(get_db, scope="function")]


def commit_isolated(work: Callable[[Session], T]) -> T:
    """Runs and commits an independent short transaction (e.g. rate counters, failed logins, mail tokens).
    Never commits unrelated pending changes sitting on the request session."""
    with SessionLocal() as db:
        try:
            result = work(db)
            db.commit()
            return result
        except Exception:
            db.rollback()
            raise


def next_seq(db: Session) -> int:
    """
    The next change number. Every synced record is stamped with one, and a pull asks for "everything after N".
    The UPDATE holds the counter row until the transaction ends, so numbers become visible in order and a
    pull can never skip a change that commits late.
    """
    value = db.execute(text("UPDATE counters SET value = value + 1 WHERE name = 'sync' RETURNING value")).scalar()
    if value is None:
        db.execute(text("INSERT INTO counters (name, value) VALUES ('sync', 1)"))
        return 1
    return int(value)


def current_seq(db: Session) -> int:
    return int(db.execute(text("SELECT value FROM counters WHERE name = 'sync'")).scalar() or 0)
