"""End-to-end FastAPI integration tests covering API modules, SQLite persistence, QR, billing & all UI routes."""
from pathlib import Path

from fastapi.testclient import TestClient

from rms.main import create_app


def test_full_restaurant_flow_and_html_pages():
    app = create_app(db_adapter="memory", escalation_interval_sec=60)
    with TestClient(app) as client:
        # 1. Health & all UI surfaces render cleanly
        health = client.get("/health")
        assert health.status_code == 200
        assert health.json()["dbAdapter"] == "memory"

        for page in ("/", "/customer", "/guest", "/restaurant", "/ops", "/kiosk", "/kds", "/display"):
            resp = client.get(page)
            assert resp.status_code == 200, f"Expected 200 for {page}"
            assert "Rasoi Flow" in resp.text

        for asset in ("/static/styles.css", "/static/common.js", "/static/customer.js", "/static/restaurant.js"):
            r_asset = client.get(asset)
            assert r_asset.status_code == 200, f"Expected 200 for {asset}"

        # 2. Entry detection auto-assigns a table
        entry = client.post(
            "/v1/entry/events",
            json={"direction": "IN", "partySize": 2, "source": "CAMERA_AI", "confidence": 0.97},
        )
        assert entry.status_code == 201
        data = entry.json()
        table_id = data["assignedTable"]["id"]
        session_id = data["session"]["id"]

        # 3. Real SVG QR endpoints for table menu & UPI checkout
        tqr = client.get(f"/v1/qr/table/{table_id}")
        assert tqr.status_code == 200 and "<svg" in tqr.text
        uqr = client.get("/v1/qr/upi?tableCode=T2&amountMinor=71400")
        assert uqr.status_code == 200 and "<svg" in uqr.text

        # 4. Order placed with server-side pricing, modifiers & idempotency
        order_payload = {
            "type": "DINE_IN",
            "tableId": table_id,
            "sessionId": session_id,
            "idempotencyKey": "test-idem-001",
            "items": [{
                "menuItemId": "item_paneer_tikka",
                "quantity": 2,
                "selectedModifiers": [{"groupId": "mod_spice", "optionId": "sp_hot"}],
                "specialInstructions": "Extra mint chutney",
            }],
        }
        order_res = client.post("/v1/orders", json=order_payload)
        assert order_res.status_code == 201
        order = order_res.json()["order"]
        assert order["subtotalMinor"] == 68000
        assert order["taxMinor"] == 3400
        assert order["items"][0]["selectedModifiers"][0]["label"] == "Fiery"

        # Duplicate idempotency key returns same order
        dup_ord = client.post("/v1/orders", json=order_payload)
        assert dup_ord.status_code == 200 and dup_ord.json()["deduplicated"] is True

        # 5. Kitchen bumps order to READY, recalls back to PREPARING, then READY again
        bump = client.post(f"/v1/orders/{order['id']}/bump", json={"targetStatus": "READY"})
        assert bump.status_code == 200 and bump.json()["order"]["status"] == "READY"
        recall = client.post(f"/v1/orders/{order['id']}/recall")
        assert recall.status_code == 200 and recall.json()["order"]["status"] == "PREPARING"
        client.post(f"/v1/orders/{order['id']}/bump", json={"targetStatus": "READY"})

        # 6. Guest raises request & duplicate is deduplicated
        r1 = client.post("/v1/requests", json={"tableId": table_id, "type": "WATER", "note": "Cold"})
        assert r1.status_code == 201
        r2 = client.post("/v1/requests", json={"tableId": table_id, "type": "WATER"})
        assert r2.status_code == 200 and r2.json()["deduplicated"] is True

        # 7. Bill, promo discount, GST invoice, UPI claim -> cashier confirm -> table CLEANING
        bill_res = client.get(f"/v1/bills/session/{session_id}")
        assert bill_res.status_code == 200
        bill = bill_res.json()["bill"]
        assert bill["totalMinor"] == 71400

        disc = client.post(f"/v1/bills/{bill['id']}/discount", json={"promoCode": "WELCOME10"})
        assert disc.status_code == 200
        assert disc.json()["bill"]["discountMinor"] == 6800

        # Guest initiates UPI claim (INITIATED, not yet PAID)
        upi_pay = client.post(f"/v1/bills/{bill['id']}/pay", json={"provider": "UPI_QR", "tipMinor": 2000})
        assert upi_pay.status_code == 200
        payment = upi_pay.json()["payment"]
        assert payment["status"] == "INITIATED"
        assert upi_pay.json()["bill"]["status"] != "PAID"

        # Cashier confirms UPI payment
        conf = client.post(f"/v1/payments/{payment['id']}/confirm")
        assert conf.status_code == 200
        assert conf.json()["bill"]["status"] == "PAID"

        # Printable GST invoice page renders cleanly
        inv = client.get(f"/invoice/{bill['id']}")
        assert inv.status_code == 200 and "CGST" in inv.text and "SGST" in inv.text

        # Table is now queued for cleaning
        tables = client.get("/v1/tables").json()["tables"]
        updated = next(t for t in tables if t["id"] == table_id)
        assert updated["state"] == "CLEANING"

        # Refund paid bill
        ref = client.post(f"/v1/bills/{bill['id']}/refund", json={"reason": "Test refund"})
        assert ref.status_code == 200 and ref.json()["bill"]["status"] == "REFUNDED"

        # CSV exports work
        assert client.get("/v1/analytics/export/orders.csv").status_code == 200
        assert client.get("/v1/analytics/export/bills.csv").status_code == 200


def test_stock_control_and_table_transfer():
    app = create_app(db_adapter="memory", escalation_interval_sec=60)
    with TestClient(app) as client:
        # Set stock count to 2 on gulab tiramisu
        upd = client.patch("/v1/menu/items/item_gulab_tiramisu", json={"stockCount": 2})
        assert upd.status_code == 200 and upd.json()["item"]["stockCount"] == 2

        # Ordering 3 fails with insufficient stock
        bad = client.post("/v1/orders", json={"type": "TAKEAWAY", "items": [{"menuItemId": "item_gulab_tiramisu", "quantity": 3}]})
        assert bad.status_code == 409

        # Ordering 2 succeeds and auto-86s the item
        ok = client.post("/v1/orders", json={"type": "TAKEAWAY", "items": [{"menuItemId": "item_gulab_tiramisu", "quantity": 2}]})
        assert ok.status_code == 201
        oid = ok.json()["order"]["id"]
        menu_items = client.get("/v1/menu").json()["items"]
        tiramisu = next(m for m in menu_items if m["id"] == "item_gulab_tiramisu")
        assert tiramisu["stockCount"] == 0 and tiramisu["isAvailable"] is False

        # Cancelling restores stock and availability
        client.post(f"/v1/orders/{oid}/cancel", json={"reason": "Guest changed mind"})
        menu_items = client.get("/v1/menu").json()["items"]
        tiramisu = next(m for m in menu_items if m["id"] == "item_gulab_tiramisu")
        assert tiramisu["stockCount"] == 2 and tiramisu["isAvailable"] is True

        # Transfer occupied table T1 to available table T2
        tr = client.post("/v1/tables/tbl_t1/transfer", json={"targetTableId": "tbl_t2"})
        assert tr.status_code == 200
        assert tr.json()["fromTable"]["state"] == "CLEANING"
        assert tr.json()["toTable"]["state"] == "OCCUPIED"


def test_sqlite_persistence_across_restart(tmp_path: Path):
    db_file = str(tmp_path / "test_rasoi.db")
    app1 = create_app(db_adapter="sqlite", sqlite_path=db_file, escalation_interval_sec=60)
    with TestClient(app1) as c1:
        res = c1.post("/v1/orders", json={"type": "TAKEAWAY", "guestName": "Kavya", "items": [{"menuItemId": "item_jeera_rice", "quantity": 1}]})
        assert res.status_code == 201
        ord_num = res.json()["order"]["orderNumber"]
        c1.patch("/v1/settings", json={"upiId": "mycafe@okaxis"})
        c1.post("/v1/reservations", json={"guestName": "Vikram", "partySize": 4, "reservedFor": "2026-12-24T20:00"})

    app2 = create_app(db_adapter="sqlite", sqlite_path=db_file, escalation_interval_sec=60)
    with TestClient(app2) as c2:
        orders = c2.get("/v1/orders").json()["orders"]
        assert any(o["orderNumber"] == ord_num and o["guestName"] == "Kavya" for o in orders)
        settings = c2.get("/v1/settings").json()["branch"]["settings"]
        assert settings["upiId"] == "mycafe@okaxis"
        reservations = c2.get("/v1/reservations").json()["reservations"]
        assert any(r["guestName"] == "Vikram" for r in reservations)


def test_staff_pin_auth_and_form_actions():
    app = create_app(db_adapter="memory", escalation_interval_sec=60)
    with TestClient(app) as client:
        assert client.post("/v1/auth/staff/login", json={"pin": "0000"}).status_code == 401
        ok = client.post("/v1/auth/staff/login", json={"pin": "9999"})
        assert ok.status_code == 200
        assert ok.json()["staff"]["role"] == "MANAGER"

        # Cashier PIN works too
        csh = client.post("/v1/auth/staff/login", json={"pin": "3333"})
        assert csh.status_code == 200
        assert csh.json()["staff"]["role"] == "CASHIER"

        # Progressive HTML form action (kiosk seat)
        resp = client.post(
            "/ui/kiosk/event",
            data={"party_size": "2", "action": "kiosk_in"},
            follow_redirects=True,
        )
        assert resp.status_code == 200
        assert "Auto-assigned Table" in resp.text
