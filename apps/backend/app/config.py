"""Settings, read from environment variables (or a `.env` file beside this folder's README)."""
from functools import lru_cache

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

DEV_SECRET = "dev-only-secret-change-me"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # "production" refuses to start with the development secret.
    environment: str = "development"
    database_url: str = "sqlite:///./paisa.db"
    jwt_secret: str = DEV_SECRET
    # Owner-only endpoints (deletion queue, reports). Empty keeps them switched off entirely.
    admin_token: str = ""
    # Abuse ceilings, counted in the database so they hold across server instances.
    signups_per_hour: int = 30
    lookups_per_hour: int = 60
    friend_requests_per_hour: int = 30
    invites_per_hour: int = 20
    reports_per_day: int = 20
    deletion_requests_per_hour: int = 3
    deletion_requests_global_per_hour: int = 30
    access_token_minutes: int = 15
    refresh_token_days: int = 60
    reauth_token_minutes: int = 5
    invite_days: int = 7
    # Clerk (optional sign-in provider: email code, Google, or Clerk password). Empty JWKS URL keeps it switched off.
    clerk_jwks_url: str = ""
    clerk_secret_key: str = ""
    # Optional comma-separated list of allowed Clerk `azp` values (checked when non-empty).
    clerk_authorized_parties: str = ""
    # Comma-separated origins allowed to call from a browser (the website).
    cors_origins: str = "https://paisa-pals.vercel.app"
    # "local" reads bill photos with a model running on your own machine (an Ollama server); "none" turns reading off.
    # Photos are never sent to an outside AI service.
    ai_provider: str = "none"
    local_ai_url: str = "http://localhost:11434"
    local_ai_model: str = "gemma3:4b"
    local_ai_timeout_seconds: int = 120
    # Sign-in is refused for an email address after this many wrong passwords within the window.
    login_max_failures: int = 8
    login_lock_minutes: int = 15
    # "Forgot password" emails. Without SMTP_HOST the feature is off and the app says so.
    website_url: str = "https://paisa-pals.vercel.app"
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    mail_from: str = ""
    password_reset_minutes: int = 30
    password_resets_per_hour: int = 3
    # "Confirm your email" links, sent through the same SMTP settings as password reset.
    email_verify_minutes: int = 1440
    email_verifies_per_hour: int = 3
    max_upload_bytes: int = 8 * 1024 * 1024
    # Reads of bill photos and payment screenshots one signed-in person may ask for in an hour.
    ai_reads_per_hour: int = 30
    # Cards a person may offer to the shared list in a day.
    card_suggestions_per_day: int = 20
    # Optional managed encrypted backup (private Vercel Blob). Disabled until owner approves and configures.
    backup_storage_provider: str = "none"
    backup_max_bytes: int = 4_000_000
    backup_keep_count: int = 3
    backup_global_max_bytes: int = 500_000_000
    backup_uploads_per_user_per_day: int = 3
    backup_uploads_global_per_day: int = 50
    backup_downloads_per_user_per_hour: int = 6
    backup_downloads_global_per_day: int = 60
    blob_read_write_token: str = ""
    blob_api_base_url: str = "https://blob.vercel-storage.com"
    # Optional structured logging controls (stdout JSON for Vercel runtime logs).
    log_level: str = "INFO"
    slow_query_ms: int = 500
    slow_request_ms: int = 1500
    sync_page_size: int = 200

    @property
    def origins(self) -> list[str]:
        return [item.strip() for item in self.cors_origins.split(",") if item.strip()]

    @property
    def clerk_azp_allowlist(self) -> set[str]:
        return {item.strip() for item in self.clerk_authorized_parties.split(",") if item.strip()}

    @model_validator(mode="after")
    def _use_psycopg_v3(self):
        # Hosted PostgreSQL addresses usually come as postgres:// or postgresql://; SQLAlchemy's default driver
        # for those schemes is psycopg2, which is not installed. Route both to the psycopg v3 driver.
        for prefix in ("postgres://", "postgresql://"):
            if self.database_url.startswith(prefix):
                self.database_url = f"postgresql+psycopg://{self.database_url[len(prefix):]}"
                break
        return self


@lru_cache
def get_settings() -> Settings:
    settings = Settings()
    if settings.environment == "production" and settings.jwt_secret == DEV_SECRET:
        raise RuntimeError("Set JWT_SECRET before running in production.")
    return settings
