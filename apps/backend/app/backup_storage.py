"""Pluggable private object storage for optional encrypted backups.

Stays disabled (`none`) until the owner approves the vendor, limits and disclosures and configures
`BACKUP_STORAGE_PROVIDER=vercel_blob` plus `BLOB_READ_WRITE_TOKEN` on the server.
"""
import hashlib
import json
from typing import Protocol

import httpx

from .config import get_settings


class BackupStorageUnavailable(RuntimeError):
    """Raised when managed backup storage is disabled or unreachable."""


class BackupStorage(Protocol):
    @property
    def enabled(self) -> bool: ...
    def put(self, path: str, data: bytes) -> int: ...
    def head(self, path: str) -> int | None: ...
    def get(self, path: str) -> bytes | None: ...
    def delete(self, path: str) -> None: ...


class DisabledBackupStorage:
    enabled = False

    def put(self, path: str, data: bytes) -> int:
        raise BackupStorageUnavailable("Managed encrypted backup is not enabled on this server.")

    def head(self, path: str) -> int | None:
        return None

    def get(self, path: str) -> bytes | None:
        raise BackupStorageUnavailable("Managed encrypted backup is not enabled on this server.")

    def delete(self, path: str) -> None:
        raise BackupStorageUnavailable("Managed encrypted backup is not enabled on this server.")


class VercelBlobStorage:
    """Minimal private Vercel Blob client using server-side credentials only."""

    def __init__(self, token: str, base_url: str = "https://blob.vercel-storage.com"):
        self._token = token
        self._base_url = base_url.rstrip("/")
        self.enabled = bool(token)

    def _headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self._token}"}

    def put(self, path: str, data: bytes) -> int:
        if not self.enabled:
            raise BackupStorageUnavailable("Managed backup credentials are missing.")
        res = httpx.put(
            f"{self._base_url}/{path.lstrip('/')}",
            content=data,
            headers={
                **self._headers(),
                "Content-Type": "application/json",
                "x-add-random-suffix": "0",
                "x-vercel-blob-access": "private",
            },
            timeout=30,
        )
        if res.status_code >= 400:
            raise BackupStorageUnavailable(f"Blob put failed ({res.status_code})")
        return len(data)

    def head(self, path: str) -> int | None:
        if not self.enabled:
            raise BackupStorageUnavailable("Managed backup credentials are missing.")
        res = httpx.head(f"{self._base_url}/{path.lstrip('/')}", headers=self._headers(), timeout=15)
        if res.status_code == 404:
            return None
        if res.status_code >= 400:
            raise BackupStorageUnavailable(f"Blob head failed ({res.status_code})")
        length = res.headers.get("content-length")
        return int(length) if length and length.isdigit() else 0

    def get(self, path: str) -> bytes | None:
        if not self.enabled:
            raise BackupStorageUnavailable("Managed backup credentials are missing.")
        res = httpx.get(f"{self._base_url}/{path.lstrip('/')}", headers=self._headers(), timeout=30)
        if res.status_code == 404:
            return None
        if res.status_code >= 400:
            raise BackupStorageUnavailable(f"Blob get failed ({res.status_code})")
        return res.content

    def delete(self, path: str) -> None:
        if not self.enabled:
            raise BackupStorageUnavailable("Managed backup credentials are missing.")
        res = httpx.post(
            f"{self._base_url}/delete",
            json={"urls": [f"{self._base_url}/{path.lstrip('/')}"]},
            headers=self._headers(),
            timeout=15,
        )
        if res.status_code == 404:
            return
        if res.status_code >= 400:
            raise BackupStorageUnavailable(f"Blob delete failed ({res.status_code})")


def get_backup_storage() -> BackupStorage:
    settings = get_settings()
    if settings.backup_storage_provider.lower() == "vercel_blob" and settings.blob_read_write_token:
        return VercelBlobStorage(settings.blob_read_write_token, settings.blob_api_base_url)
    return DisabledBackupStorage()


def validate_locked_backup_envelope(raw: bytes) -> tuple[int, str]:
    """Validates that bytes are a supported passphrase-locked Paisa backup envelope without decrypting."""
    try:
        parsed = json.loads(raw.decode("utf-8"))
    except Exception as error:
        raise ValueError("That file is not a valid locked backup.") from error
    if not isinstance(parsed, dict):
        raise ValueError("That file is not a valid locked backup.")
    if parsed.get("app") != "paisa" or parsed.get("kind") != "locked-backup":
        raise ValueError("Only passphrase-locked backups can be uploaded.")
    version = parsed.get("backupVersion")
    if version != 1:
        raise ValueError("That backup format version is not supported.")
    if parsed.get("cipher") != "AES-256-GCM":
        raise ValueError("Unsupported backup encryption format.")
    kdf = parsed.get("kdf")
    if not isinstance(kdf, dict) or kdf.get("name") != "PBKDF2-SHA256":
        raise ValueError("Unsupported backup key derivation settings.")
    iterations = kdf.get("iterations")
    if not isinstance(iterations, int) or isinstance(iterations, bool) or iterations < 10_000 or iterations > 2_000_000:
        raise ValueError("Backup key derivation settings are out of range.")
    for field in ("nonce", "data"):
        val = parsed.get(field)
        if not isinstance(val, str) or not val:
            raise ValueError("Locked backup envelope is incomplete.")
    if not isinstance(kdf.get("salt"), str) or not kdf.get("salt"):
        raise ValueError("Locked backup salt is missing.")
    return 1, hashlib.sha256(raw).hexdigest()
