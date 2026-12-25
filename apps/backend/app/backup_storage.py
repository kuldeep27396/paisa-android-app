"""Pluggable private object storage for optional encrypted backups.

Stays disabled (`none`) until the owner approves the vendor, limits and disclosures and configures
`BACKUP_STORAGE_PROVIDER=vercel_blob` plus `BLOB_READ_WRITE_TOKEN` on the server.
Uses the official `vercel-blob` Python SDK (`vercel.blob.sync`) instead of bespoke REST requests.
"""
import hashlib
import json
import os
from typing import Protocol

from .config import get_settings


class BackupStorageUnavailable(RuntimeError):
    """Raised when managed backup storage is disabled or unreachable."""


class BackupStorage(Protocol):
    @property
    def enabled(self) -> bool: ...
    def put(self, path: str, data: bytes) -> tuple[str | None, int]: ...
    def head(self, target: str) -> int | None: ...
    def get(self, target: str) -> bytes | None: ...
    def delete(self, target: str) -> None: ...


class DisabledBackupStorage:
    enabled = False

    def put(self, path: str, data: bytes) -> tuple[str | None, int]:
        raise BackupStorageUnavailable("Managed encrypted backup is not enabled on this server.")

    def head(self, target: str) -> int | None:
        return None

    def get(self, target: str) -> bytes | None:
        raise BackupStorageUnavailable("Managed encrypted backup is not enabled on this server.")

    def delete(self, target: str) -> None:
        raise BackupStorageUnavailable("Managed encrypted backup is not enabled on this server.")


class VercelBlobStorage:
    """Private Vercel Blob client backed by the official `vercel-blob` Python SDK."""

    def __init__(self, token: str):
        self._token = token
        self.enabled = bool(token)
        if token and not os.environ.get("BLOB_READ_WRITE_TOKEN"):
            os.environ["BLOB_READ_WRITE_TOKEN"] = token

    def _sdk(self):
        if not self.enabled:
            raise BackupStorageUnavailable("Managed backup credentials are missing.")
        try:
            from vercel.blob import errors, sync as blob
        except ImportError as error:
            raise BackupStorageUnavailable("The vercel-blob SDK is not installed on this server.") from error
        return blob, errors

    def put(self, path: str, data: bytes) -> tuple[str | None, int]:
        blob, errors = self._sdk()
        try:
            result = blob.put_blob(
                path.lstrip("/"),
                data,
                access="private",
                content_type="application/json",
                add_random_suffix=False,
                allow_overwrite=False,
            )
            return result.url, len(data)
        except errors.BlobError as error:
            raise BackupStorageUnavailable(f"Blob put failed ({error.status_code or error.code})") from error

    def head(self, target: str) -> int | None:
        blob, errors = self._sdk()
        try:
            meta = blob.head_blob(target.lstrip("/") if not target.startswith("http") else target)
            return int(meta.size)
        except errors.BlobNotFoundError:
            return None
        except errors.BlobError as error:
            raise BackupStorageUnavailable(f"Blob head failed ({error.status_code or error.code})") from error

    def get(self, target: str) -> bytes | None:
        blob, errors = self._sdk()
        try:
            res = blob.get_blob(
                target.lstrip("/") if not target.startswith("http") else target,
                access="private",
            )
            return bytes(res.body)
        except errors.BlobNotFoundError:
            return None
        except errors.BlobError as error:
            raise BackupStorageUnavailable(f"Blob get failed ({error.status_code or error.code})") from error

    def delete(self, target: str) -> None:
        blob, errors = self._sdk()
        try:
            blob.delete_blob(target.lstrip("/") if not target.startswith("http") else target)
        except errors.BlobNotFoundError:
            return
        except errors.BlobError as error:
            raise BackupStorageUnavailable(f"Blob delete failed ({error.status_code or error.code})") from error


def get_backup_storage() -> BackupStorage:
    settings = get_settings()
    if settings.backup_storage_provider.lower() == "vercel_blob" and settings.blob_read_write_token:
        return VercelBlobStorage(settings.blob_read_write_token)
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
