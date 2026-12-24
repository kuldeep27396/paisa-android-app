from collections.abc import Iterator

from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from .config import get_settings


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
    """One transaction per request: committed when the handler returns, rolled back when it raises."""
    db = SessionLocal()
    try:
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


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
