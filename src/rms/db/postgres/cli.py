"""CLI for PostgreSQL migrations and seeding: python -m rms.db.postgres.cli migrate|seed"""
from __future__ import annotations

import sys

from ...config import load_settings
from .store import run_migrations, seed_branch_if_empty


def main() -> None:
    cmd = sys.argv[1] if len(sys.argv) > 1 else "migrate"
    settings = load_settings()
    if not settings.database_url:
        print("[db] DATABASE_URL environment variable is required.", file=sys.stderr)
        sys.exit(1)

    if cmd == "migrate":
        applied = run_migrations(settings.database_url, settings.db_ssl)
        if applied:
            print(f"[db] Applied migrations: {', '.join(applied)}")
        else:
            print("[db] Database schema is already up to date.")
    elif cmd == "seed":
        run_migrations(settings.database_url, settings.db_ssl)
        seeded = seed_branch_if_empty(settings.database_url, settings.branch_id, settings.db_ssl)
        if seeded:
            print(f"[db] Seeded branch {settings.branch_id} with Rasoi Flow initial data.")
        else:
            print(f"[db] Branch {settings.branch_id} already exists — skipping seed.")
    else:
        print(f"[db] Unknown command: {cmd}. Use 'migrate' or 'seed'.", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
