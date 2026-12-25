"""Optional managed encrypted backup API tests (in-memory storage fake, no live Blob calls)."""
import json

from app.backup_storage import BackupStorageUnavailable, get_backup_storage
from app.db import SessionLocal
from app.main import app
from app.models import BackupCleanup, BackupSnapshot


def locked_envelope(tag: str = "one") -> bytes:
    return json.dumps({
        "app": "paisa",
        "kind": "locked-backup",
        "backupVersion": 1,
        "cipher": "AES-256-GCM",
        "kdf": {"name": "PBKDF2-SHA256", "iterations": 150000, "salt": "c2FsdA=="},
        "nonce": "bm9uY2U=",
        "data": f"ciphertext-{tag}",
    }).encode("utf-8")


class MemoryStorage:
    def __init__(self, enabled: bool = True):
        self.enabled = enabled
        self.objects: dict[str, bytes] = {}
        self.fail_put = False
        self.fail_delete = False

    def put(self, path: str, data: bytes) -> int:
        if self.fail_put:
            raise BackupStorageUnavailable("put boom")
        self.objects[path] = data
        return len(data)

    def head(self, path: str) -> int | None:
        raw = self.objects.get(path)
        return None if raw is None else len(raw)

    def get(self, path: str) -> bytes | None:
        return self.objects.get(path)

    def delete(self, path: str) -> None:
        if self.fail_delete:
            raise BackupStorageUnavailable("delete boom")
        self.objects.pop(path, None)


def test_disabled_by_default(client, asha):
    cap = client.get("/api/v1/backups/capabilities")
    assert cap.status_code == 200
    assert cap.json()["enabled"] is False
    assert cap.json()["max_bytes"] == 4_000_000
    assert cap.json()["keep_count"] == 3
    res = client.post(
        "/api/v1/backups",
        content=locked_envelope(),
        headers={**asha.headers, "Idempotency-Key": "b-off", "Content-Type": "application/json"},
    )
    assert res.status_code == 503


def test_validation_replay_isolation_retention_and_cleanup(client, asha, bala):
    store = MemoryStorage()
    app.dependency_overrides[get_backup_storage] = lambda: store

    # Rejects plaintext and oversized files.
    plain = json.dumps({"app": "paisa", "kind": "backup", "backupVersion": 1, "data": {}}).encode()
    assert client.post(
        "/api/v1/backups", content=plain,
        headers={**asha.headers, "Idempotency-Key": "plain-1", "Content-Type": "application/json"},
    ).status_code == 422
    huge = b"x" * 4_000_001
    assert client.post(
        "/api/v1/backups", content=huge,
        headers={**asha.headers, "Idempotency-Key": "huge-1", "Content-Type": "application/json"},
    ).status_code == 413

    # Upload 1 + idempotent replay + conflicting replay.
    raw1 = locked_envelope("1")
    r1 = client.post(
        "/api/v1/backups", content=raw1,
        headers={**asha.headers, "Idempotency-Key": "k1", "Content-Type": "application/json"},
    )
    assert r1.status_code == 201
    snap1 = r1.json()["id"]
    replay = client.post(
        "/api/v1/backups", content=raw1,
        headers={**asha.headers, "Idempotency-Key": "k1", "Content-Type": "application/json"},
    )
    assert replay.status_code == 200 and replay.json()["id"] == snap1
    conflict = client.post(
        "/api/v1/backups", content=locked_envelope("other"),
        headers={**asha.headers, "Idempotency-Key": "k1", "Content-Type": "application/json"},
    )
    assert conflict.status_code == 409

    # Owner isolation: Bala cannot see or download Asha's snapshot.
    assert bala.get("/api/v1/backups").json()["snapshots"] == []
    assert bala.get(f"/api/v1/backups/{snap1}").status_code == 404
    dl = asha.get(f"/api/v1/backups/{snap1}")
    assert dl.status_code == 200 and dl.content == raw1
    assert dl.headers["cache-control"] == "no-store"

    # Upload 3 more (4 total) -> keeps newest 3 and prunes the oldest.
    for i in (2, 3, 4):
        res = client.post(
            "/api/v1/backups", content=locked_envelope(str(i)),
            headers={**asha.headers, "Idempotency-Key": f"k{i}", "Content-Type": "application/json"},
        )
        assert res.status_code == 201
    listed = asha.get("/api/v1/backups").json()["snapshots"]
    assert len(listed) == 3
    assert snap1 not in [s["id"] for s in listed]

    # Failed upload leaves the 3 good snapshots untouched.
    store.fail_put = True
    failed = client.post(
        "/api/v1/backups", content=locked_envelope("5"),
        headers={**asha.headers, "Idempotency-Key": "k5", "Content-Type": "application/json"},
    )
    assert failed.status_code == 503
    assert len(asha.get("/api/v1/backups").json()["snapshots"]) == 3
    store.fail_put = False

    # Delete-all requires confirm=true; deleting with failing storage leaves durable cleanup rows.
    assert client.delete("/api/v1/backups", headers=asha.headers).status_code == 400
    store.fail_delete = True
    reauth = client.post("/api/v1/auth/reauth", json={"password": "correct horse"}, headers=asha.headers).json()["reauth_token"]
    assert client.delete("/api/v1/users/me", headers={**asha.headers, "X-Reauth-Token": reauth}).status_code == 204
    with SessionLocal() as db:
        assert db.query(BackupSnapshot).filter(BackupSnapshot.owner_id == asha.id, BackupSnapshot.state == "ready").count() == 0
        assert db.query(BackupCleanup).count() >= 3
