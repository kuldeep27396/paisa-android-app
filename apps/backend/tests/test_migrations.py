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


def test_upgrade_merges_duplicate_people_and_blocks_new_live_duplicates():
    db_path = os.path.join(tempfile.mkdtemp(prefix="paisa-migrations-"), "dupes.db")
    alembic(db_path, "upgrade", "0013")
    db = sqlite3.connect(db_path)
    person = dict(display_name="Rohan", is_me=0, canon="g:creator-1", upi_vpa=None, updated_at="2026-12-26 00:00:00", deleted=0, revision=1)
    db.execute("INSERT INTO people (id, owner_id, display_name, is_me, canon, upi_vpa, updated_at, deleted, revision, seq)"
               " VALUES ('p1', 'user-1', :display_name, :is_me, :canon, :upi_vpa, :updated_at, :deleted, :revision, 1)", person)
    db.execute("INSERT INTO people (id, owner_id, display_name, is_me, canon, upi_vpa, updated_at, deleted, revision, seq)"
               " VALUES ('p2', 'user-1', :display_name, :is_me, :canon, :upi_vpa, :updated_at, :deleted, :revision, 2)", person)
    db.commit()
    db.close()

    alembic(db_path, "upgrade", "head")
    db = sqlite3.connect(db_path)
    rows = db.execute("SELECT id, deleted, seq, revision FROM people WHERE canon = 'g:creator-1' ORDER BY id").fetchall()
    assert rows[0] == ("p1", 0, 1, 1)
    assert rows[1][0] == "p2" and rows[1][1] == 1
    assert rows[1][2] > 2 and rows[1][3] == 2
    assert db.execute("SELECT value FROM counters WHERE name = 'sync'").fetchone()[0] >= rows[1][2]
    try:
        db.execute("INSERT INTO people (id, owner_id, display_name, is_me, canon, upi_vpa, updated_at, deleted, revision, seq)"
                   " VALUES ('p3', 'user-1', 'Rohan again', 0, 'g:creator-1', NULL, '2026-12-26 01:00:00', 0, 1, 3)")
        db.commit()
        raise AssertionError("a second live copy of the same person must be refused")
    except sqlite3.IntegrityError:
        pass
    # A tombstoned copy and a later live re-add still share canon legitimately.
    db.execute("INSERT INTO people (id, owner_id, display_name, is_me, canon, upi_vpa, updated_at, deleted, revision, seq)"
               " VALUES ('p4', 'user-1', 'Rohan re-added', 0, 'g:creator-1', NULL, '2026-12-26 02:00:00', 1, 1, 4)")
    db.commit()
    db.close()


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
