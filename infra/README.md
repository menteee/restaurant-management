# Infrastructure (`infra`)

Deployment manifests, environment templates, and operational utility scripts.

## Structure

- `docker/` — Dockerfiles and `docker-compose.yml` (Postgres, Redis, API, Vision simulator)
- `env/` — Environment configuration templates (`local`, `staging`, `prod`)
- `scripts/` — Database seeding, printable table QR sheet generation, and health checks
