"""Seeded Rasoi Flow store for zero-config local runs and tests."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from ..security import hash_pin
from ..shared.enums import DEFAULT_SLA_MINUTES, DEFAULT_TAX_RATE_BPS
from ..shared.money import compute_tax_minor
from .types import DataStore


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _iso_ago(minutes: float) -> str:
    return (datetime.now(timezone.utc) - timedelta(minutes=minutes)).isoformat().replace("+00:00", "Z")


def _iso_ahead(minutes: float) -> str:
    return (datetime.now(timezone.utc) + timedelta(minutes=minutes)).isoformat().replace("+00:00", "Z")


def create_seeded_store(branch_id: str = "branch_01") -> DataStore:
    now = _iso_now()

    branch = {
        "id": branch_id,
        "branchId": branch_id,
        "name": "Rasoi Flow — Koramangala",
        "currency": "INR",
        "taxRateBps": DEFAULT_TAX_RATE_BPS,
        "timezone": "Asia/Kolkata",
        "settings": {
            "tagline": "Modern Indian Kitchen & Craft Bar",
            "address": "42, 80 Feet Road, Koramangala 4th Block, Bengaluru 560034",
            "phone": "+91 80 4123 7890",
            "gstin": "29ABCDE1234F1Z5",
            "upiId": "rasoiflow@upi",
            "upiMerchantName": "Rasoi Flow",
            "serviceChargeBps": 0,
            "serviceOpen": True,
            "receiptFooter": "Thank you for dining with us! Show this receipt for 10% off your next visit with WELCOME10.",
            "autoSeatTimeoutSec": 300,
            "defaultPrepTimeMin": 12,
            "takeawayEnabled": True,
            "slaMinutesByRequest": dict(DEFAULT_SLA_MINUTES),
            "maxPartySize": 10,
            "avgTurnTimeMin": 42,
            "promoCodes": {
                "WELCOME10": {"percent": 10, "maxDiscountMinor": 50000, "minSubtotalMinor": 30000, "active": True, "label": "10% off (up to ₹500)"},
                "FLAT100": {"amountMinor": 10000, "minSubtotalMinor": 60000, "active": True, "label": "₹100 off above ₹600"},
            },
        },
        "createdAt": _iso_ago(600),
        "updatedAt": now,
    }

    zones = [
        {"id": "zone_main", "branchId": branch_id, "name": "Main Hall", "sortOrder": 1, "createdAt": now, "updatedAt": now},
        {"id": "zone_window", "branchId": branch_id, "name": "Window Booths", "sortOrder": 2, "createdAt": now, "updatedAt": now},
        {"id": "zone_patio", "branchId": branch_id, "name": "Garden Patio", "sortOrder": 3, "createdAt": now, "updatedAt": now},
    ]

    tables = [
        {"id": "tbl_t1", "branchId": branch_id, "zoneId": "zone_main", "code": "T1", "capacity": 2, "state": "OCCUPIED", "qrSecretVersion": 1, "currentSessionId": "ses_t1", "floorPosition": {"x": 4, "y": 10, "width": 16, "height": 22, "shape": "round"}, "occupancyConfidence": 0.96, "lastStateChangedAt": _iso_ago(24), "createdAt": now, "updatedAt": now},
        {"id": "tbl_t2", "branchId": branch_id, "zoneId": "zone_main", "code": "T2", "capacity": 4, "state": "AVAILABLE", "qrSecretVersion": 1, "currentSessionId": None, "floorPosition": {"x": 24, "y": 10, "width": 20, "height": 22, "shape": "rect"}, "occupancyConfidence": 0.04, "lastStateChangedAt": _iso_ago(18), "createdAt": now, "updatedAt": now},
        {"id": "tbl_t3", "branchId": branch_id, "zoneId": "zone_main", "code": "T3", "capacity": 4, "state": "OCCUPIED", "qrSecretVersion": 1, "currentSessionId": "ses_t3", "floorPosition": {"x": 48, "y": 10, "width": 20, "height": 22, "shape": "rect"}, "occupancyConfidence": 0.93, "lastStateChangedAt": _iso_ago(15), "createdAt": now, "updatedAt": now},
        {"id": "tbl_t4", "branchId": branch_id, "zoneId": "zone_main", "code": "T4", "capacity": 6, "state": "RESERVED", "qrSecretVersion": 1, "currentSessionId": None, "floorPosition": {"x": 72, "y": 10, "width": 24, "height": 22, "shape": "rect"}, "occupancyConfidence": 0.12, "lastStateChangedAt": _iso_ago(3), "createdAt": now, "updatedAt": now},
        {"id": "tbl_t5", "branchId": branch_id, "zoneId": "zone_window", "code": "W1", "capacity": 2, "state": "AVAILABLE", "qrSecretVersion": 1, "currentSessionId": None, "floorPosition": {"x": 4, "y": 42, "width": 18, "height": 22, "shape": "round"}, "occupancyConfidence": 0.03, "lastStateChangedAt": _iso_ago(31), "createdAt": now, "updatedAt": now},
        {"id": "tbl_t6", "branchId": branch_id, "zoneId": "zone_window", "code": "W2", "capacity": 4, "state": "CLEANING", "qrSecretVersion": 1, "currentSessionId": None, "floorPosition": {"x": 26, "y": 42, "width": 22, "height": 22, "shape": "rect"}, "occupancyConfidence": 0.08, "lastStateChangedAt": _iso_ago(2), "createdAt": now, "updatedAt": now},
        {"id": "tbl_t7", "branchId": branch_id, "zoneId": "zone_window", "code": "W3", "capacity": 4, "state": "BILL_REQUESTED", "qrSecretVersion": 1, "currentSessionId": "ses_w3", "floorPosition": {"x": 52, "y": 42, "width": 22, "height": 22, "shape": "rect"}, "occupancyConfidence": 0.91, "lastStateChangedAt": _iso_ago(1), "createdAt": now, "updatedAt": now},
        {"id": "tbl_t8", "branchId": branch_id, "zoneId": "zone_patio", "code": "P1", "capacity": 2, "state": "AVAILABLE", "qrSecretVersion": 1, "currentSessionId": None, "floorPosition": {"x": 4, "y": 74, "width": 18, "height": 20, "shape": "round"}, "occupancyConfidence": 0.02, "lastStateChangedAt": _iso_ago(40), "createdAt": now, "updatedAt": now},
        {"id": "tbl_t9", "branchId": branch_id, "zoneId": "zone_patio", "code": "P2", "capacity": 4, "state": "AVAILABLE", "qrSecretVersion": 1, "currentSessionId": None, "floorPosition": {"x": 28, "y": 74, "width": 22, "height": 20, "shape": "rect"}, "occupancyConfidence": 0.05, "lastStateChangedAt": _iso_ago(20), "createdAt": now, "updatedAt": now},
        {"id": "tbl_t10", "branchId": branch_id, "zoneId": "zone_patio", "code": "P3", "capacity": 8, "state": "AVAILABLE", "qrSecretVersion": 1, "currentSessionId": None, "floorPosition": {"x": 56, "y": 74, "width": 32, "height": 20, "shape": "rect"}, "occupancyConfidence": 0.01, "lastStateChangedAt": _iso_ago(55), "createdAt": now, "updatedAt": now},
    ]

    sessions = [
        {"id": "ses_t1", "branchId": branch_id, "tableId": "tbl_t1", "partySize": 2, "source": "VISION_AUTO", "status": "ACTIVE", "startedAt": _iso_ago(24), "endedAt": None, "tokenHash": "seed_t1", "createdAt": _iso_ago(24), "updatedAt": now},
        {"id": "ses_t3", "branchId": branch_id, "tableId": "tbl_t3", "partySize": 4, "source": "QR_DIRECT", "status": "ACTIVE", "startedAt": _iso_ago(15), "endedAt": None, "tokenHash": "seed_t3", "createdAt": _iso_ago(15), "updatedAt": now},
        {"id": "ses_w3", "branchId": branch_id, "tableId": "tbl_t7", "partySize": 3, "source": "KIOSK", "status": "BILLING", "startedAt": _iso_ago(48), "endedAt": None, "tokenHash": "seed_w3", "createdAt": _iso_ago(48), "updatedAt": now},
    ]

    categories = [
        {"id": "cat_small", "branchId": branch_id, "name": "Small Plates", "description": "Crisp starters & tandoor bites", "sortOrder": 1, "active": True, "createdAt": now, "updatedAt": now},
        {"id": "cat_mains", "branchId": branch_id, "name": "Signatures & Curries", "description": "Slow-simmered bowls & plates", "sortOrder": 2, "active": True, "createdAt": now, "updatedAt": now},
        {"id": "cat_breads", "branchId": branch_id, "name": "Breads & Rice", "description": "Artisan naans & aromatic rice", "sortOrder": 3, "active": True, "createdAt": now, "updatedAt": now},
        {"id": "cat_drinks", "branchId": branch_id, "name": "Craft Beverages", "description": "House coolers, chai & cold brews", "sortOrder": 4, "active": True, "createdAt": now, "updatedAt": now},
        {"id": "cat_dessert", "branchId": branch_id, "name": "Desserts", "description": "Warm sweets to finish", "sortOrder": 5, "active": True, "createdAt": now, "updatedAt": now},
    ]

    menu_items = [
        {"id": "item_paneer_tikka", "branchId": branch_id, "categoryId": "cat_small", "name": "Charred Malai Paneer Tikka", "description": "Smoked cottage cheese skewers, saffron yogurt glaze, pickled shallots & mint emulsion.", "priceMinor": 34000, "costMinor": 11500, "station": "GRILL", "prepTimeMin": 12, "dietaryTags": ["VEG", "GLUTEN_FREE"], "modifierGroups": [{"id": "mod_spice", "name": "Spice Level", "required": False, "maxSelect": 1, "options": [{"id": "sp_mild", "label": "Mild", "priceDeltaMinor": 0}, {"id": "sp_med", "label": "Medium", "priceDeltaMinor": 0}, {"id": "sp_hot", "label": "Fiery", "priceDeltaMinor": 0}]}], "isAvailable": True, "stockCount": None, "imageUrl": None, "sortOrder": 1, "createdAt": now, "updatedAt": now},
        {"id": "item_lotus_stem", "branchId": branch_id, "categoryId": "cat_small", "name": "Crispy Honey-Chili Lotus Stem", "description": "Tossed with toasted sesame, scallions, roasted garlic, and bird-eye chili.", "priceMinor": 29000, "costMinor": 8800, "station": "HOT", "prepTimeMin": 9, "dietaryTags": ["VEGAN", "SPICY"], "modifierGroups": [], "isAvailable": True, "stockCount": 14, "imageUrl": None, "sortOrder": 2, "createdAt": now, "updatedAt": now},
        {"id": "item_avocado_chaat", "branchId": branch_id, "categoryId": "cat_small", "name": "Burrata & Heirloom Chaat", "description": "Chilled avocado, spiced pomegranate, crisp sweet potato crisps, tamarind reduction.", "priceMinor": 38000, "costMinor": 15200, "station": "COLD", "prepTimeMin": 7, "dietaryTags": ["VEG", "GLUTEN_FREE"], "modifierGroups": [], "isAvailable": True, "stockCount": 8, "imageUrl": None, "sortOrder": 3, "createdAt": now, "updatedAt": now},
        {"id": "item_butter_chicken", "branchId": branch_id, "categoryId": "cat_mains", "name": "Smoked Makhani Chicken", "description": "Charcoal-grilled chicken thighs simmered in heirloom tomato butter gravy & kasuri methi.", "priceMinor": 49000, "costMinor": 17500, "station": "HOT", "prepTimeMin": 16, "dietaryTags": ["GLUTEN_FREE", "CONTAINS_NUTS"], "modifierGroups": [{"id": "mod_portion", "name": "Portion", "required": False, "maxSelect": 1, "options": [{"id": "pt_reg", "label": "Regular", "priceDeltaMinor": 0}, {"id": "pt_lg", "label": "Sharing Bowl", "priceDeltaMinor": 24000}]}], "isAvailable": True, "stockCount": None, "imageUrl": None, "sortOrder": 1, "createdAt": now, "updatedAt": now},
        {"id": "item_dal_makhani", "branchId": branch_id, "categoryId": "cat_mains", "name": "24-Hour Black Dal", "description": "Whole urad lentils slow-cooked overnight with cultured butter and smoked cream.", "priceMinor": 39000, "costMinor": 9600, "station": "HOT", "prepTimeMin": 10, "dietaryTags": ["VEG", "GLUTEN_FREE"], "modifierGroups": [{"id": "mod_finish", "name": "Finishing", "required": False, "maxSelect": 1, "options": [{"id": "fn_butter", "label": "Classic Butter", "priceDeltaMinor": 0}, {"id": "fn_vegan", "label": "Olive Oil Finish (Vegan)", "priceDeltaMinor": 0}]}], "isAvailable": True, "stockCount": None, "imageUrl": None, "sortOrder": 2, "createdAt": now, "updatedAt": now},
        {"id": "item_coastal_curry", "branchId": branch_id, "categoryId": "cat_mains", "name": "Malabar Jackfruit Moilee", "description": "Tender young jackfruit, fresh coconut milk, curry leaf temper, ginger & kokum.", "priceMinor": 42000, "costMinor": 13000, "station": "HOT", "prepTimeMin": 14, "dietaryTags": ["VEGAN", "GLUTEN_FREE"], "modifierGroups": [], "isAvailable": True, "stockCount": None, "imageUrl": None, "sortOrder": 3, "createdAt": now, "updatedAt": now},
        {"id": "item_truffle_naan", "branchId": branch_id, "categoryId": "cat_breads", "name": "Truffle Garlic Butter Naan", "description": "Clay-oven sourdough flatbread brushed with roasted garlic ghee & flaky sea salt.", "priceMinor": 12000, "costMinor": 2800, "station": "GRILL", "prepTimeMin": 5, "dietaryTags": ["VEG"], "modifierGroups": [], "isAvailable": True, "stockCount": None, "imageUrl": None, "sortOrder": 1, "createdAt": now, "updatedAt": now},
        {"id": "item_jeera_rice", "branchId": branch_id, "categoryId": "cat_breads", "name": "Aged Basmati Jeera Pulao", "description": "Fluffy long-grain basmati tempered with toasted cumin and green cardamom.", "priceMinor": 19000, "costMinor": 4200, "station": "HOT", "prepTimeMin": 6, "dietaryTags": ["VEGAN", "GLUTEN_FREE"], "modifierGroups": [], "isAvailable": True, "stockCount": None, "imageUrl": None, "sortOrder": 2, "createdAt": now, "updatedAt": now},
        {"id": "item_mango_fizz", "branchId": branch_id, "categoryId": "cat_drinks", "name": "Alphonso Yuzu Spritz", "description": "Fresh mango purée, sparkling yuzu soda, basil seeds, and a chili-salt rim.", "priceMinor": 21000, "costMinor": 5200, "station": "BAR", "prepTimeMin": 4, "dietaryTags": ["VEGAN", "GLUTEN_FREE"], "modifierGroups": [{"id": "mod_ice", "name": "Ice", "required": False, "maxSelect": 1, "options": [{"id": "ice_reg", "label": "Regular Ice", "priceDeltaMinor": 0}, {"id": "ice_less", "label": "Less Ice", "priceDeltaMinor": 0}, {"id": "ice_none", "label": "No Ice", "priceDeltaMinor": 0}]}], "isAvailable": True, "stockCount": None, "imageUrl": None, "sortOrder": 1, "createdAt": now, "updatedAt": now},
        {"id": "item_cold_brew", "branchId": branch_id, "categoryId": "cat_drinks", "name": "Chikmagalur Jaggery Cold Brew", "description": "18-hour single-estate steep sweetened lightly with palm jaggery & orange zest.", "priceMinor": 22000, "costMinor": 4800, "station": "BAR", "prepTimeMin": 3, "dietaryTags": ["VEGAN", "GLUTEN_FREE"], "modifierGroups": [], "isAvailable": True, "stockCount": 12, "imageUrl": None, "sortOrder": 2, "createdAt": now, "updatedAt": now},
        {"id": "item_masala_chai", "branchId": branch_id, "categoryId": "cat_drinks", "name": "Single-Origin Cutting Chai", "description": "Assam leaf brewed with crushed ginger, green cardamom, and oat or dairy milk.", "priceMinor": 14000, "costMinor": 2600, "station": "BAR", "prepTimeMin": 4, "dietaryTags": ["VEG", "GLUTEN_FREE"], "modifierGroups": [], "isAvailable": True, "stockCount": None, "imageUrl": None, "sortOrder": 3, "createdAt": now, "updatedAt": now},
        {"id": "item_gulab_tiramisu", "branchId": branch_id, "categoryId": "cat_dessert", "name": "Saffron Rasmalai Tres Leches", "description": "Airy sponge soaked in cardamom-saffron milk, pistachio crumble, rose petals.", "priceMinor": 28000, "costMinor": 7800, "station": "COLD", "prepTimeMin": 5, "dietaryTags": ["VEG", "CONTAINS_NUTS"], "modifierGroups": [], "isAvailable": True, "stockCount": 6, "imageUrl": None, "sortOrder": 1, "createdAt": now, "updatedAt": now},
    ]

    o1_sub = 34000 + 39000 + 24000
    o2_sub = 49000 + 21000 * 2 + 12000 * 2
    o3_sub = 42000 + 19000 + 22000

    orders = [
        {
            "id": "ord_201", "branchId": branch_id, "orderNumber": "#201", "sessionId": "ses_w3",
            "tableId": "tbl_t7", "tableCode": "W3", "type": "DINE_IN", "status": "SERVED", "notes": None,
            "subtotalMinor": o3_sub, "taxMinor": compute_tax_minor(o3_sub), "totalMinor": o3_sub + compute_tax_minor(o3_sub),
            "placedAt": _iso_ago(45), "estimatedReadyAt": _iso_ago(30), "readyAt": _iso_ago(28), "servedAt": _iso_ago(25),
            "createdAt": _iso_ago(45), "updatedAt": _iso_ago(25),
            "items": [
                {"id": "oi_1", "orderId": "ord_201", "menuItemId": "item_coastal_curry", "nameSnapshot": "Malabar Jackfruit Moilee", "unitPriceMinor": 42000, "quantity": 1, "selectedModifiers": [], "station": "HOT", "status": "SERVED", "specialInstructions": None, "startedAt": _iso_ago(40), "readyAt": _iso_ago(28)},
                {"id": "oi_2", "orderId": "ord_201", "menuItemId": "item_jeera_rice", "nameSnapshot": "Aged Basmati Jeera Pulao", "unitPriceMinor": 19000, "quantity": 1, "selectedModifiers": [], "station": "HOT", "status": "SERVED", "specialInstructions": None, "startedAt": _iso_ago(40), "readyAt": _iso_ago(31)},
                {"id": "oi_3", "orderId": "ord_201", "menuItemId": "item_cold_brew", "nameSnapshot": "Chikmagalur Jaggery Cold Brew", "unitPriceMinor": 22000, "quantity": 1, "selectedModifiers": [], "station": "BAR", "status": "SERVED", "specialInstructions": None, "startedAt": _iso_ago(44), "readyAt": _iso_ago(41)},
            ],
        },
        {
            "id": "ord_202", "branchId": branch_id, "orderNumber": "#202", "sessionId": "ses_t1",
            "tableId": "tbl_t1", "tableCode": "T1", "type": "DINE_IN", "status": "READY", "notes": "Serve naan hot with dal",
            "subtotalMinor": o1_sub, "taxMinor": compute_tax_minor(o1_sub), "totalMinor": o1_sub + compute_tax_minor(o1_sub),
            "placedAt": _iso_ago(12), "estimatedReadyAt": _iso_ahead(1), "readyAt": _iso_ago(1), "servedAt": None,
            "createdAt": _iso_ago(12), "updatedAt": _iso_ago(1),
            "items": [
                {"id": "oi_4", "orderId": "ord_202", "menuItemId": "item_paneer_tikka", "nameSnapshot": "Charred Malai Paneer Tikka", "unitPriceMinor": 34000, "quantity": 1, "selectedModifiers": [{"groupId": "mod_spice", "groupName": "Spice Level", "optionId": "sp_med", "label": "Medium", "priceDeltaMinor": 0}], "station": "GRILL", "status": "READY", "specialInstructions": None, "startedAt": _iso_ago(10), "readyAt": _iso_ago(2)},
                {"id": "oi_5", "orderId": "ord_202", "menuItemId": "item_dal_makhani", "nameSnapshot": "24-Hour Black Dal", "unitPriceMinor": 39000, "quantity": 1, "selectedModifiers": [], "station": "HOT", "status": "READY", "specialInstructions": None, "startedAt": _iso_ago(9), "readyAt": _iso_ago(1)},
                {"id": "oi_6", "orderId": "ord_202", "menuItemId": "item_truffle_naan", "nameSnapshot": "Truffle Garlic Butter Naan", "unitPriceMinor": 12000, "quantity": 2, "selectedModifiers": [], "station": "GRILL", "status": "READY", "specialInstructions": None, "startedAt": _iso_ago(6), "readyAt": _iso_ago(1)},
            ],
        },
        {
            "id": "ord_203", "branchId": branch_id, "orderNumber": "#203", "sessionId": "ses_t3",
            "tableId": "tbl_t3", "tableCode": "T3", "type": "DINE_IN", "status": "PREPARING", "notes": None,
            "subtotalMinor": o2_sub, "taxMinor": compute_tax_minor(o2_sub), "totalMinor": o2_sub + compute_tax_minor(o2_sub),
            "placedAt": _iso_ago(6), "estimatedReadyAt": _iso_ahead(10), "readyAt": None, "servedAt": None,
            "createdAt": _iso_ago(6), "updatedAt": _iso_ago(5),
            "items": [
                {"id": "oi_7", "orderId": "ord_203", "menuItemId": "item_butter_chicken", "nameSnapshot": "Smoked Makhani Chicken", "unitPriceMinor": 49000, "quantity": 1, "selectedModifiers": [], "station": "HOT", "status": "PREPARING", "specialInstructions": "Less cream if possible", "startedAt": _iso_ago(5), "readyAt": None},
                {"id": "oi_8", "orderId": "ord_203", "menuItemId": "item_mango_fizz", "nameSnapshot": "Alphonso Yuzu Spritz", "unitPriceMinor": 21000, "quantity": 2, "selectedModifiers": [], "station": "BAR", "status": "QUEUED", "specialInstructions": None, "startedAt": None, "readyAt": None},
                {"id": "oi_9", "orderId": "ord_203", "menuItemId": "item_truffle_naan", "nameSnapshot": "Truffle Garlic Butter Naan", "unitPriceMinor": 12000, "quantity": 2, "selectedModifiers": [], "station": "GRILL", "status": "QUEUED", "specialInstructions": None, "startedAt": None, "readyAt": None},
            ],
        },
    ]

    requests = [
        {"id": "req_101", "branchId": branch_id, "tableId": "tbl_t7", "tableCode": "W3", "sessionId": "ses_w3", "type": "BILL", "priority": "HIGH", "note": "Prefer UPI QR at table", "status": "OPEN", "assignedStaffId": None, "assignedStaffName": None, "slaDueAt": _iso_ahead(2), "acknowledgedAt": None, "resolvedAt": None, "escalatedAt": None, "createdAt": _iso_ago(1), "updatedAt": _iso_ago(1)},
        {"id": "req_102", "branchId": branch_id, "tableId": "tbl_t1", "tableCode": "T1", "sessionId": "ses_t1", "type": "WATER", "priority": "NORMAL", "note": "Regular temperature", "status": "OPEN", "assignedStaffId": None, "assignedStaffName": None, "slaDueAt": _iso_ahead(3), "acknowledgedAt": None, "resolvedAt": None, "escalatedAt": None, "createdAt": _iso_ago(1), "updatedAt": _iso_ago(1)},
    ]

    entry_events = [
        {"id": "ent_4", "branchId": branch_id, "deviceId": "cam_entrance_01", "direction": "OUT", "partySize": 2, "zoneId": "zone_main", "confidence": 0.92, "source": "CAMERA_AI", "detectedAt": _iso_ago(5), "assignedTableId": None, "waitlistId": None, "createdAt": _iso_ago(5), "updatedAt": _iso_ago(5)},
        {"id": "ent_3", "branchId": branch_id, "deviceId": "kiosk_main", "direction": "IN", "partySize": 4, "zoneId": "zone_main", "confidence": 1.0, "source": "KIOSK", "detectedAt": _iso_ago(15), "assignedTableId": "tbl_t3", "waitlistId": None, "createdAt": _iso_ago(15), "updatedAt": _iso_ago(15)},
        {"id": "ent_2", "branchId": branch_id, "deviceId": "cam_entrance_01", "direction": "IN", "partySize": 2, "zoneId": "zone_main", "confidence": 0.96, "source": "CAMERA_AI", "detectedAt": _iso_ago(24), "assignedTableId": "tbl_t1", "waitlistId": None, "createdAt": _iso_ago(24), "updatedAt": _iso_ago(24)},
        {"id": "ent_1", "branchId": branch_id, "deviceId": "cam_entrance_01", "direction": "IN", "partySize": 3, "zoneId": "zone_main", "confidence": 0.95, "source": "CAMERA_AI", "detectedAt": _iso_ago(49), "assignedTableId": "tbl_t7", "waitlistId": None, "createdAt": _iso_ago(49), "updatedAt": _iso_ago(49)},
    ]

    waitlist = [
        {"id": "wl_1", "branchId": branch_id, "tokenNumber": "W-101", "partySize": 6, "guestLabel": "Aarav", "contactChannel": "+91 98450 11223", "status": "CALLED", "assignedTableId": "tbl_t4", "estimatedWaitMin": 2, "calledAt": _iso_ago(3), "createdAt": _iso_ago(11), "updatedAt": _iso_ago(3)},
    ]

    reservations = [
        {"id": "res_1", "branchId": branch_id, "code": "R-301", "guestName": "Ananya Iyer", "phone": "+91 99001 44556", "partySize": 4, "reservedFor": _iso_ahead(90), "tableId": "tbl_t4", "tableCode": "T4", "status": "CONFIRMED", "notes": "Anniversary dinner, window preferred", "createdAt": _iso_ago(120), "updatedAt": _iso_ago(120)},
    ]

    staff = [
        {"id": "stf_mgr", "branchId": branch_id, "name": "Meera (Manager)", "role": "MANAGER", "assignedStations": ["HOT", "COLD", "GRILL", "BAR", "PASS"], "active": True, "pinHash": hash_pin("9999"), "createdAt": now, "updatedAt": now},
        {"id": "stf_kds", "branchId": branch_id, "name": "Rohan (Chef)", "role": "KITCHEN", "assignedStations": ["HOT", "GRILL", "COLD", "BAR", "PASS"], "active": True, "pinHash": hash_pin("2222"), "createdAt": now, "updatedAt": now},
        {"id": "stf_csh", "branchId": branch_id, "name": "Ravi (Cashier)", "role": "CASHIER", "assignedStations": ["PASS"], "active": True, "pinHash": hash_pin("3333"), "createdAt": now, "updatedAt": now},
        {"id": "stf_run", "branchId": branch_id, "name": "Priya (Runner)", "role": "RUNNER", "assignedStations": ["PASS"], "active": True, "pinHash": hash_pin("1111"), "createdAt": now, "updatedAt": now},
    ]

    feedback = [
        {"id": "fb_1", "branchId": branch_id, "tableCode": "P1", "sessionId": None, "rating": 5, "foodRating": 5, "serviceRating": 5, "comment": "Butter naan and black dal were incredible, zero waiting!", "createdAt": _iso_ago(180)},
        {"id": "fb_2", "branchId": branch_id, "tableCode": "W1", "sessionId": None, "rating": 4, "foodRating": 5, "serviceRating": 4, "comment": "Love the easy QR ordering and instant UPI checkout.", "createdAt": _iso_ago(95)},
    ]

    return DataStore(
        branch=branch,
        zones={z["id"]: z for z in zones},
        tables={t["id"]: t for t in tables},
        sessions={s["id"]: s for s in sessions},
        entry_events=entry_events,
        processed_event_ids=set(),
        waitlist={w["id"]: w for w in waitlist},
        reservations={r["id"]: r for r in reservations},
        categories={c["id"]: c for c in categories},
        menu_items={m["id"]: m for m in menu_items},
        orders={o["id"]: o for o in orders},
        requests={r["id"]: r for r in requests},
        bills={},
        payments={},
        staff={st["id"]: st for st in staff},
        feedback=feedback,
        audit_logs=[],
        next_order_seq=204,
        next_waitlist_seq=102,
        next_reservation_seq=302,
    )
