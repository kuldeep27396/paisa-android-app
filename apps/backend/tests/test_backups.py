"""Optional managed encrypted backup API tests (faked storage + official vercel-blob SDK contract)."""
import hashlib
import json
import pathlib
import sys
import types

from app.backup_storage import BackupStorageUnavailable, VercelBlobStorage, get_backup_storage
from app.config import get_settings
from app.db import SessionLocal
from app.main import app
from app.models import BackupCleanup, BackupSnapshot
from app.ops import run_cleanup

FIXTURE = pathlib.Path(__file__).parent / "fixtures" / "locked-backup.json"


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
        self.urls: dict[str, str] = {}
        self.deleted_targets: list[str] = []
        self.fail_put = False
        self.fail_delete = False
        self.corrupt_get = False

    def put(self, path: str, data: bytes) -> tuple[str | None, int]:
        if self.fail_put:
            raise BackupStorageUnavailable("put boom")
        url = f"https://store.private.blob.vercel-storage.com/{path}"
        self.objects[url] = data
        self.urls[path] = url
        return url, len(data)

    def head(self, target: str) -> int | None:
        raw = self.objects.get(target)
        return None if raw is None else len(raw)

    def get(self, target: str) -> bytes | None:
        raw = self.objects.get(target)
        if raw is not None and self.corrupt_get:
            return raw + b"!"
        return raw

    def delete(self, target: str) -> None:
        self.deleted_targets.append(target)
        if self.fail_delete:
            raise BackupStorageUnavailable("delete boom")
        self.objects.pop(target, None)


def test_disabled_by_default(client, asha):
    cap = client.get("/api/v1/backups/capabilities")
    assert cap.status_code == 200
    body = cap.json()
    assert body["enabled"] is False
    assert body["max_bytes"] == 4_000_000
    assert body["keep_count"] == 3
    assert body["global_max_bytes"] == 500_000_000
    assert body["uploads_per_user_per_day"] == 3
    assert body["downloads_per_user_per_hour"] == 6
    res = client.post(
        "/api/v1/backups",
        content=locked_envelope(),
        headers={**asha.headers, "Idempotency-Key": "b-off", "Content-Type": "application/json"},
    )
    assert res.status_code == 503


def test_vercel_blob_sdk_adapter_uses_private_access_and_returned_url(monkeypatch):
    calls: list[tuple] = []

    class FakeBlobError(Exception):
        def __init__(self, status_code=500, code="err"):
            super().__init__(code)
            self.status_code = status_code
            self.code = code

    class FakeNotFound(FakeBlobError):
        pass

    fake_sync = types.ModuleType("vercel.blob.sync")
    fake_errors = types.ModuleType("vercel.blob.errors")
    fake_errors.BlobError = FakeBlobError
    fake_errors.BlobNotFoundError = FakeNotFound

    def put_blob(pathname, body, **kwargs):
        calls.append(("put", pathname, kwargs))
        return types.SimpleNamespace(url=f"https://abc.private.blob.vercel-storage.com/{pathname}")

    def head_blob(target):
        calls.append(("head", target))
        return types.SimpleNamespace(size=123)

    def get_blob(target, **kwargs):
        calls.append(("get", target, kwargs))
        return types.SimpleNamespace(body=b"payload")

    def delete_blob(target):
        calls.append(("delete", target))

    fake_sync.put_blob = put_blob
    fake_sync.head_blob = head_blob
    fake_sync.get_blob = get_blob
    fake_sync.delete_blob = delete_blob

    monkeypatch.setitem(sys.modules, "vercel.blob.sync", fake_sync)
    monkeypatch.setitem(sys.modules, "vercel.blob.errors", fake_errors)
    monkeypatch.setitem(sys.modules, "vercel.blob", types.SimpleNamespace(sync=fake_sync, errors=fake_errors))

    storage = VercelBlobStorage("fake-rw-token")
    url, size = storage.put("backups/u1/s1.json", b"payload")
    assert url == "https://abc.private.blob.vercel-storage.com/backups/u1/s1.json"
    assert size == 7
    assert storage.head(url) == 123
    assert storage.get(url) == b"payload"
    storage.delete(url)

    assert calls[0] == (
        "put",
        "backups/u1/s1.json",
        {"access": "private", "content_type": "application/json", "add_random_suffix": False, "allow_overwrite": False},
    )
    assert calls[1] == ("head", url)
    assert calls[2] == ("get", url, {"access": "private"})
    assert calls[3] == ("delete", url)


def test_real_aes256_roundtrip_integrity_limits_and_cleanup(client, asha, bala, monkeypatch):
    store = MemoryStorage()
    app.dependency_overrides[get_backup_storage] = lambda: store

    # Allow 4 uploads for this retention test while testing rate/storage caps cleanly below.
    monkeypatch.setenv("BACKUP_UPLOADS_PER_USER_PER_DAY", "5")
    get_settings.cache_clear()

    try:
        # Rejects plaintext and oversized files.
        plain = json.dumps({"app": "paisa", "kind": "backup", "backupVersion": 1, "data": {}}).encode()
        assert client.post(
            "/api/v1/backups", content=plain,
            headers={**asha.headers, "Idempotency-Key": "plain-1", "Content-Type": "application/json"},
        ).status_code == 422
        assert client.post(
            "/api/v1/backups", content=b"x" * 4_000_001,
            headers={**asha.headers, "Idempotency-Key": "huge-1", "Content-Type": "application/json"},
        ).status_code == 413

        # Upload real TS-generated AES-256-GCM locked backup fixture + replay + conflict.
        raw_fixture = FIXTURE.read_bytes()
        expected_sha = hashlib.sha256(raw_fixture).hexdigest()
        r1 = client.post(
            "/api/v1/backups", content=raw_fixture,
            headers={**asha.headers, "Idempotency-Key": "k1", "Content-Type": "application/json"},
        )
        assert r1.status_code == 201
        snap1 = r1.json()["id"]
        assert r1.json()["sha256"] == expected_sha

        replay = client.post(
            "/api/v1/backups", content=raw_fixture,
            headers={**asha.headers, "Idempotency-Key": "k1", "Content-Type": "application/json"},
        )
        assert replay.status_code == 200 and replay.json()["id"] == snap1
        conflict = client.post(
            "/api/v1/backups", content=locked_envelope("other"),
            headers={**asha.headers, "Idempotency-Key": "k1", "Content-Type": "application/json"},
        )
        assert conflict.status_code == 409

        # Owner isolation + exact-byte download + SHA-256 mismatch detection.
        assert bala.get("/api/v1/backups").json()["snapshots"] == []
        assert bala.get(f"/api/v1/backups/{snap1}").status_code == 404
        dl = asha.get(f"/api/v1/backups/{snap1}")
        assert dl.status_code == 200 and dl.content == raw_fixture
        assert dl.headers["cache-control"] == "no-store"

        store.corrupt_get = True
        assert asha.get(f"/api/v1/backups/{snap1}").status_code == 502
        store.corrupt_get = False

        # Upload 3 more (4 total) -> keeps newest 3 and prunes oldest using returned object_url.
        for i in (2, 3, 4):
            res = client.post(
                "/api/v1/backups", content=locked_envelope(str(i)),
                headers={**asha.headers, "Idempotency-Key": f"k{i}", "Content-Type": "application/json"},
            )
            assert res.status_code == 201
        listed = asha.get("/api/v1/backups").json()["snapshots"]
        assert len(listed) == 3
        assert snap1 not in [s["id"] for s in listed]
        assert any(t.startswith("https://store.private.blob.vercel-storage.com/") for t in store.deleted_targets)

        # Failed upload leaves the 3 good snapshots untouched and does not burn the daily allowance.
        store.fail_put = True
        failed = client.post(
            "/api/v1/backups", content=locked_envelope("5"),
            headers={**asha.headers, "Idempotency-Key": "k5", "Content-Type": "application/json"},
        )
        assert failed.status_code == 503
        assert len(asha.get("/api/v1/backups").json()["snapshots"]) == 3
        store.fail_put = False

        # 5th success still fits the allowance; the 6th attempt hits the user daily limit.
        fifth = client.post(
            "/api/v1/backups", content=locked_envelope("5"),
            headers={**asha.headers, "Idempotency-Key": "k5-retry", "Content-Type": "application/json"},
        )
        assert fifth.status_code == 201
        limited = client.post(
            "/api/v1/backups", content=locked_envelope("6"),
            headers={**asha.headers, "Idempotency-Key": "k6", "Content-Type": "application/json"},
        )
        assert limited.status_code == 429

        # Global storage cap triggers 507 cleanly.
        monkeypatch.setenv("BACKUP_GLOBAL_MAX_BYTES", "100")
        get_settings.cache_clear()
        full = client.post(
            "/api/v1/backups", content=locked_envelope("bala-1"),
            headers={**bala.headers, "Idempotency-Key": "bk1", "Content-Type": "application/json"},
        )
        assert full.status_code == 507
        monkeypatch.setenv("BACKUP_GLOBAL_MAX_BYTES", "500000000")
        get_settings.cache_clear()

        # Delete-all requires confirm=true; deleting with failing storage leaves durable cleanup rows with object_url.
        assert client.delete("/api/v1/backups", headers=asha.headers).status_code == 400
        store.fail_delete = True
        reauth = client.post("/api/v1/auth/reauth", json={"password": "correct horse"}, headers=asha.headers).json()["reauth_token"]
        assert client.delete("/api/v1/users/me", headers={**asha.headers, "X-Reauth-Token": reauth}).status_code == 204
        with SessionLocal() as db:
            assert db.query(BackupSnapshot).filter(BackupSnapshot.owner_id == asha.id, BackupSnapshot.state == "ready").count() == 0
            queued = db.query(BackupCleanup).all()
            account_deleted = [item for item in queued if item.reason == "account_deleted"]
            assert len(account_deleted) >= 3
            assert all(item.object_url and item.object_url.startswith("https://store.private.blob.vercel-storage.com/") for item in account_deleted)

        # Once storage recovers, ops cleanup drains every queued object URL.
        store.fail_delete = False
        monkeypatch.setattr("app.ops.get_backup_storage", lambda: store)
        report = run_cleanup(retry_storage=True)
        assert report["backup_cleanup_backlog"] == 0
        assert report["backup_objects_cleaned"] >= 3
    finally:
        get_settings.cache_clear()


def test_admin_ops_cleanup_requires_token(client, monkeypatch):
    monkeypatch.setenv("ADMIN_TOKEN", "ops-secret-123")
    get_settings.cache_clear()
    try:
        assert client.post("/api/v1/admin/ops/cleanup").status_code == 404
        assert client.post("/api/v1/admin/ops/cleanup", headers={"X-Admin-Token": "wrong"}).status_code == 404
        ok = client.post("/api/v1/admin/ops/cleanup", headers={"X-Admin-Token": "ops-secret-123"})
        assert ok.status_code == 200 and ok.json()["ok"] is True
    finally:
        get_settings.cache_clear()
