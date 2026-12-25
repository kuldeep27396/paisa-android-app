"""Tasks 23–25: Readiness probe, ops cleanup CLI, and concurrent/duplicate write checks."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.db import SessionLocal
from app.main import app
from app.models import BackupCleanup, BackupSnapshot, RateHit
from app.ops import run_cleanup
from tests.conftest import befriend, expense, group, person


def test_ready_probe_reports_ok_and_503_on_outage(client, monkeypatch):
    ok = client.get("/ready")
    assert ok.status_code == 200
    assert ok.json() == {"ready": True, "database": "ok"}

    class BrokenSession:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def execute(self, *_args, **_kwargs):
            raise RuntimeError("db down")

    monkeypatch.setattr("app.main.SessionLocal", lambda: BrokenSession())
    down = client.get("/ready")
    assert down.status_code == 503
    assert down.json() == {"ready": False, "database": "unavailable"}


def test_ops_cleanup_retires_stale_rows_and_backup_reservations(client):
    old = datetime.now(timezone.utc) - timedelta(hours=2)
    with SessionLocal() as db:
        db.add(RateHit(key="u1", action="lookup", created_at=datetime.now(timezone.utc) - timedelta(days=2)))
        db.add(
            BackupSnapshot(
                id="stale-snap",
                owner_id="owner-1",
                object_path="backups/owner-1/stale-snap.json",
                format_version=1,
                size_bytes=123,
                sha256="a" * 64,
                state="pending",
                idempotency_key="stale-k",
                created_at=old,
                updated_at=old,
            )
        )
        db.commit()

    report = run_cleanup(retry_storage=False)
    assert report["ok"] is True
    assert report["removed"]["rate_hits"] == 1
    assert report["removed"]["stale_backup_reservations"] == 1
    assert report["backup_cleanup_backlog"] == 1
    with SessionLocal() as db:
        assert db.get(BackupSnapshot, "stale-snap").state == "failed"
        assert db.query(BackupCleanup).filter(BackupCleanup.object_path == "backups/owner-1/stale-snap.json").count() == 1


def test_parallel_equivalent_idempotent_requests_create_one_row(client, asha, bala):
    befriend(asha, bala)
    me = asha.me_person()
    asha.push("people", "p-bala", person("Bala", linked=bala.id))
    asha.push("groups", "g-conc", group([me, "p-bala"], name="Concurrent"))

    def send_once(_i: int):
        tc = TestClient(app, raise_server_exceptions=False)
        return tc.put(
            "/api/v1/sync/expenses/e-conc",
            json={"id": "e-conc", "deleted": False, **expense("g-conc", me, {me: 60000, "p-bala": 60000}, amount=120000)},
            headers=asha.headers,
        ).status_code

    with ThreadPoolExecutor(max_workers=4) as pool:
        codes = list(pool.map(send_once, range(4)))
    assert all(code in (200, 409, 503) for code in codes)
    pulled = asha.pull(fresh=True)
    matches = [e for e in pulled["expenses"] if e["id"] == "e-conc"]
    assert len(matches) == 1
    assert matches[0]["amount_minor"] == 120000
