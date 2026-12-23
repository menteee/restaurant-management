"""PostgreSQL integration test verifying migrations, seeding, persistence, and restart recovery."""
import os
import time

import pytest
from fastapi.testclient import TestClient

from rms.main import create_app

TEST_DB_URL = os.getenv("TEST_DATABASE_URL")


@pytest.mark.skipif(not TEST_DB_URL, reason="TEST_DATABASE_URL not set")
def test_postgres_persistence_and_restart():
    idem_key = f"py_idem_{int(time.time() * 1000)}"

    # Boot #1
    app1 = create_app(
        db_adapter="postgres",
        database_url=TEST_DB_URL,
        db_ssl=False,
        db_auto_migrate=True,
        branch_id="branch_01",
        escalation_interval_sec=60,
    )
    with TestClient(app1) as c1:
        health = c1.get("/health")
        assert health.status_code == 200
        assert health.json()["dbAdapter"] == "postgres"
        assert health.json()["db"]["ok"] is True

        entry = c1.post(
            "/v1/entry/events",
            headers={"x-event-id": idem_key},
            json={"direction": "IN", "partySize": 2, "source": "CAMERA_AI", "confidence": 0.98},
        )
        assert entry.status_code == 201
        table_id = entry.json()["assignedTable"]["id"]
        session_id = entry.json()["session"]["id"]

        order_res = c1.post(
            "/v1/orders",
            json={
                "type": "DINE_IN",
                "tableId": table_id,
                "sessionId": session_id,
                "items": [{"menuItemId": "item_lotus_stem", "quantity": 2}],
            },
        )
        assert order_res.status_code == 201
        order_id = order_res.json()["order"]["id"]
        order_num = order_res.json()["order"]["orderNumber"]

        req_res = c1.post(
            "/v1/requests",
            json={"tableId": table_id, "type": "NAPKINS", "note": "Extra napkins (Python)"},
        )
        assert req_res.status_code == 201
        req_id = req_res.json()["request"]["id"]

    # Boot #2: fresh in-process state hydrated purely from PostgreSQL
    app2 = create_app(
        db_adapter="postgres",
        database_url=TEST_DB_URL,
        db_ssl=False,
        db_auto_migrate=False,
        branch_id="branch_01",
        escalation_interval_sec=60,
    )
    with TestClient(app2) as c2:
        orders = c2.get("/v1/orders").json()["orders"]
        found_ord = next((o for o in orders if o["id"] == order_id), None)
        assert found_ord is not None
        assert found_ord["orderNumber"] == order_num
        assert found_ord["subtotalMinor"] == 58000

        reqs = c2.get("/v1/requests").json()["requests"]
        found_req = next((r for r in reqs if r["id"] == req_id), None)
        assert found_req is not None
        assert found_req["note"] == "Extra napkins (Python)"

        dup = c2.post(
            "/v1/entry/events",
            headers={"x-event-id": idem_key},
            json={"direction": "IN", "partySize": 2, "source": "CAMERA_AI", "confidence": 0.98},
        )
        assert dup.status_code == 200
        assert dup.json()["deduplicated"] is True
