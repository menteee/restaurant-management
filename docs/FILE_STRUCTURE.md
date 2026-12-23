# File Structure Guide (100% Python)

```text
restaurant-management/
├── pyproject.toml                   # Python package & pytest configuration
├── requirements.txt                 # Free runtime dependencies (FastAPI, Uvicorn, Jinja2, Pydantic, psycopg3)
├── requirements-dev.txt             # Dev/test dependencies (pytest, httpx)
├── .env.example                     # Environment variable template
├── README.md                        # Setup and run guide
│
├── docs/                            # Architecture, data model, event contracts
│
├── src/rms/
│   ├── __init__.py
│   ├── main.py                      # FastAPI app factory, WebSocket hub, SLA background loop
│   ├── config.py                    # Env settings loader
│   ├── context.py                   # AppContext, audit logger, token extractor
│   ├── security.py                  # PIN hashing, HMAC tokens, QR signing, webhook HMAC
│   ├── shared/
│   │   ├── enums.py                 # Stations, states, SLA defaults, labels
│   │   ├── models.py                # Pydantic v2 validation schemas
│   │   ├── state_machines.py        # Transition guards & order status derivation
│   │   └── money.py                 # GST calculation & INR formatter
│   ├── db/
│   │   ├── types.py                 # DataStore dataclass
│   │   ├── memory.py                # Seeded in-memory store (zero-DB dev/test)
│   │   └── postgres/
│   │       ├── migrations.py        # Versioned DDL (18 normalized tables)
│   │       ├── store.py             # psycopg3 adapter with fingerprinted ACID sync
│   │       └── cli.py               # python -m rms.db.postgres.cli migrate|seed
│   ├── adapters/
│   │   ├── payments.py              # MOCK / UPI_QR / CARD_GATEWAY / CASH
│   │   └── notifications.py         # Alert history dispatcher
│   ├── realtime/
│   │   └── hub.py                   # Async WebSocket room manager
│   ├── jobs/
│   │   └── escalation.py            # Asyncio SLA escalation watcher
│   ├── modules/                     # FastAPI REST routers
│   │   ├── auth.py
│   │   ├── tables.py
│   │   ├── entry.py
│   │   ├── menu.py
│   │   ├── orders.py
│   │   ├── requests.py
│   │   ├── billing.py
│   │   └── analytics.py
│   └── web/                         # Jinja2 server-rendered UI
│       ├── routes.py                # /, /kiosk, /guest, /kds, /display, /ops + form handlers
│       ├── static/styles.css        # Shared hospitality CSS (light & dark themes)
│       └── templates/               # base, kiosk, guest, kds, display, ops HTML templates
│
├── services/vision/                 # Pure Python edge worker (tripwire ROI, HMAC emitter, simulator)
├── infra/
│   ├── docker/                      # Dockerfile.api + docker-compose.yml (Postgres + API + Vision)
│   ├── env/                         # local.env.example
│   └── scripts/                     # generate_qr_manifest.py, healthcheck.py
└── tests/                           # pytest unit, API, HTML UI, and real Postgres tests
```
