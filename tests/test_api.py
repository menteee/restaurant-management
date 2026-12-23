"""End-to-end FastAPI integration tests covering API modules, auth, and all 5 Jinja2 pages."""
from fastapi.testclient import TestClient

from rms.main import create_app


def test_full_restaurant_flow_and_html_pages():
    app = create_app(db_adapter="memory", escalation_interval_sec=60)
    with TestClient(app) as client:
        # 1. Health & all 5 Jinja2 HTML surfaces render cleanly
        health = client.get("/health")
        assert health.status_code == 200
        assert health.json()["dbAdapter"] == "memory"

        for page in ("/kiosk", "/guest", "/kds", "/display", "/ops"):
            resp = client.get(page)
            assert resp.status_code == 200, f"Expected 200 for {page}"
            assert "Rasoi Flow" in resp.text

        # 2. Entry detection auto-assigns a table
        entry = client.post(
            "/v1/entry/events",
            json={"direction": "IN", "partySize": 2, "source": "CAMERA_AI", "confidence": 0.97},
        )
        assert entry.status_code == 201
        data = entry.json()
        table_id = data["assignedTable"]["id"]
        session_id = data["session"]["id"]

        # 3. Order placed with server-side pricing
        order_res = client.post(
            "/v1/orders",
            json={
                "type": "DINE_IN",
                "tableId": table_id,
                "sessionId": session_id,
                "items": [{"menuItemId": "item_paneer_tikka", "quantity": 2}],
            },
        )
        assert order_res.status_code == 201
        order = order_res.json()["order"]
        assert order["subtotalMinor"] == 68000
        assert order["taxMinor"] == 3400

        # 4. Kitchen bumps order to READY
        bump = client.post(f"/v1/orders/{order['id']}/bump", json={"targetStatus": "READY"})
        assert bump.status_code == 200
        assert bump.json()["order"]["status"] == "READY"

        # 5. Guest raises request & duplicate is deduplicated
        r1 = client.post("/v1/requests", json={"tableId": table_id, "type": "WATER", "note": "Cold"})
        assert r1.status_code == 201
        r2 = client.post("/v1/requests", json={"tableId": table_id, "type": "WATER"})
        assert r2.status_code == 200
        assert r2.json()["deduplicated"] is True

        # 6. Bill & settlement transitions table to CLEANING
        bill_res = client.get(f"/v1/bills/session/{session_id}")
        assert bill_res.status_code == 200
        bill = bill_res.json()["bill"]
        assert bill["totalMinor"] == 71400

        pay = client.post(f"/v1/bills/{bill['id']}/pay", json={"provider": "MOCK", "tipMinor": 5000})
        assert pay.status_code == 200
        assert pay.json()["bill"]["status"] == "PAID"

        tables = client.get("/v1/tables").json()["tables"]
        updated = next(t for t in tables if t["id"] == table_id)
        assert updated["state"] == "CLEANING"


def test_staff_pin_auth_and_form_actions():
    app = create_app(db_adapter="memory", escalation_interval_sec=60)
    with TestClient(app) as client:
        assert client.post("/v1/auth/staff/login", json={"pin": "0000"}).status_code == 401
        ok = client.post("/v1/auth/staff/login", json={"pin": "9999"})
        assert ok.status_code == 200
        assert ok.json()["staff"]["role"] == "MANAGER"

        # Progressive HTML form action (kiosk seat)
        resp = client.post(
            "/ui/kiosk/event",
            data={"party_size": "2", "action": "kiosk_in"},
            follow_redirects=True,
        )
        assert resp.status_code == 200
        assert "Auto-assigned Table" in resp.text
