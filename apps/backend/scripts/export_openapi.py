"""Exports the FastAPI OpenAPI schema deterministically using disposable development config.

Usage:
  python scripts/export_openapi.py             # writes packages/api-contract/openapi.json
  python scripts/export_openapi.py --check     # exits non-zero if committed schema drifted
"""
import json
import os
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[3]
BACKEND = pathlib.Path(__file__).resolve().parents[1]
TARGET = ROOT / "packages" / "api-contract" / "openapi.json"


def main() -> int:
    os.environ["ENVIRONMENT"] = "development"
    os.environ["DATABASE_URL"] = "sqlite:///:memory:"
    os.environ["JWT_SECRET"] = "openapi-export-only-secret"
    os.environ["AI_PROVIDER"] = "none"
    os.environ["BACKUP_STORAGE_PROVIDER"] = "none"
    sys.path.insert(0, str(BACKEND))

    from app.main import create_app

    schema = create_app().openapi()
    rendered = json.dumps(schema, indent=2, sort_keys=True) + "\n"
    if "--check" in sys.argv:
        if not TARGET.exists():
            print(f"Missing {TARGET}; run scripts/export_openapi.py to generate it.", file=sys.stderr)
            return 1
        existing = TARGET.read_text(encoding="utf-8")
        if existing != rendered:
            print(f"OpenAPI schema drift detected in {TARGET}. Regenerate with scripts/export_openapi.py.", file=sys.stderr)
            return 1
        print(f"OpenAPI schema matches {TARGET}")
        return 0

    TARGET.parent.mkdir(parents=True, exist_ok=True)
    TARGET.write_text(rendered, encoding="utf-8")
    print(f"Wrote {TARGET}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
