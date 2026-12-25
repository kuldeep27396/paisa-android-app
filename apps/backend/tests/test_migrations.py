"""Alembic itself, in a subprocess against a fresh file: upgrade from nothing, and from the first schema with a record in it."""
import os
import sqlite3
import subprocess
import sys
import tempfile

BACKEND = os.path.join(os.path.dirname(__file__), "..")


def alembic(db_path, *args):
    env = {**os.environ, "DATABASE_URL": f"sqlite:///{db_path}"}
    result = subprocess.run([sys.executable, "-m", "alembic", *args], cwd=BACKEND, env=env, capture_output=True, text=True, timeout=180)
    assert result.returncode == 0, result.stdout + result.stderr


def test_upgrade_head_on_an_empty_database():
    db_path = os.path.join(tempfile.mkdtemp(prefix="paisa-migrations-"), "empty.db")
    alembic(db_path, "upgrade", "head")
    names = {row[0] for row in sqlite3.connect(db_path).execute("SELECT name FROM sqlite_master WHERE type='table'")}
    assert {"users", "people", "reports", "rate_hits", "account_deletion_requests"} <= names


def test_upgrade_from_the_first_schema_keeps_existing_records():
    db_path = os.path.join(tempfile.mkdtemp(prefix="paisa-migrations-"), "old.db")
    alembic(db_path, "upgrade", "0001")
    db = sqlite3.connect(db_path)
    db.execute(
        "INSERT INTO users (id, email, password_hash, google_sub, display_name, username, upi_vpa, provider, created_at)"
        " VALUES ('user-1', 'old@example.com', 'hash', NULL, 'Old User', 'olduser', NULL, 'email', '2026-01-01 00:00:00')"
    )
    db.commit()
    db.close()
    alembic(db_path, "upgrade", "head")
    db = sqlite3.connect(db_path)
    assert db.execute("SELECT display_name FROM users WHERE id = 'user-1'").fetchone() == ("Old User",)
    columns = {row[1] for row in db.execute("PRAGMA table_info(users)")}
    assert {"terms_accepted_at", "email_verified"} <= columns
    db.close()
