"""Automated tests for ColdGuard safety scoring and Flask API."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path

PROJECT_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_DIR))

import app as web_app
from safety import evaluate_dashboard, evaluate_item


class SafetyEngineTests(unittest.TestCase):
    def setUp(self) -> None:
        self.today = date(2026, 12, 14)

    def test_safe_item_has_zero_danger_and_100_safety(self) -> None:
        item = {
            "id": "1",
            "name": "Apples",
            "quantity": 50,
            "unit": "kg",
            "expiry": (self.today + timedelta(days=14)).isoformat(),
            "temperature": 3.0,
            "unit_id": "unit-a",
        }
        res = evaluate_item(item, today=self.today)
        self.assertEqual(res["danger_pct"], 0)
        self.assertEqual(res["safety_pct"], 100)
        self.assertEqual(res["level"], "safe")
        self.assertFalse(res["temp_unsafe"])
        self.assertEqual(res["warnings"], [])

    def test_unsafe_temperature_triggers_warning_or_danger(self) -> None:
        item = {
            "id": "2",
            "name": "Milk",
            "quantity": 20,
            "unit": "liters",
            "expiry": (self.today + timedelta(days=10)).isoformat(),
            "temperature": 8.0,
            "unit_id": "unit-b",
        }
        res = evaluate_item(item, today=self.today)
        self.assertTrue(res["temp_unsafe"])
        self.assertGreaterEqual(res["danger_pct"], 35)
        self.assertEqual(res["safety_pct"], 100 - res["danger_pct"])
        self.assertIn(res["level"], ("warning", "danger"))
        self.assertTrue(any("temperature is unsafe" in w for w in res["warnings"]))

    def test_expired_item_is_100_percent_danger(self) -> None:
        item = {
            "id": "3",
            "name": "Berries",
            "quantity": 10,
            "unit": "boxes",
            "expiry": (self.today - timedelta(days=2)).isoformat(),
            "temperature": 2.0,
            "unit_id": "unit-a",
        }
        res = evaluate_item(item, today=self.today)
        self.assertEqual(res["danger_pct"], 100)
        self.assertEqual(res["safety_pct"], 0)
        self.assertEqual(res["level"], "danger")
        self.assertEqual(res["expiry_status"], "EXPIRED")

    def test_dashboard_calculates_safe_percentage(self) -> None:
        units = [{"id": "unit-a", "name": "Unit A", "location": "Bay 1", "temperature": 3.0}]
        items = [
            {
                "id": "a",
                "name": "Carrots",
                "quantity": 10,
                "unit": "kg",
                "expiry": (self.today + timedelta(days=15)).isoformat(),
                "temperature": 3.0,
                "unit_id": "unit-a",
            },
            {
                "id": "b",
                "name": "Cheese",
                "quantity": 5,
                "unit": "kg",
                "expiry": (self.today - timedelta(days=1)).isoformat(),
                "temperature": 3.0,
                "unit_id": "unit-a",
            },
        ]
        dash = evaluate_dashboard(items, units, today=self.today)
        self.assertEqual(dash["summary"]["safe_items_pct"], 50)
        self.assertEqual(dash["summary"]["unsafe_items_pct"], 50)
        self.assertTrue(dash["summary"]["has_alarm"])


class FlaskApiTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        self.orig_data_file = web_app.DATA_FILE
        web_app.DATA_FILE = Path(self.tmpdir.name) / "inventory.json"
        self.client = web_app.app.test_client()

    def tearDown(self) -> None:
        web_app.DATA_FILE = self.orig_data_file
        self.tmpdir.cleanup()

    def test_crud_rescue_and_unit_temp_endpoints(self) -> None:
        res = self.client.get("/api/dashboard")
        self.assertEqual(res.status_code, 200)
        data = res.get_json()
        self.assertEqual(len(data["units"]), 3)
        self.assertEqual(len(data["items"]), 4)

        add_res = self.client.post(
            "/api/items",
            data=json.dumps(
                {
                    "name": "Peaches",
                    "quantity": 30,
                    "unit": "kg",
                    "expiry": (date.today() + timedelta(days=2)).isoformat(),
                    "temperature": 3.0,
                    "unit_id": "unit-a",
                }
            ),
            content_type="application/json",
        )
        self.assertEqual(add_res.status_code, 201)
        items = add_res.get_json()["items"]
        peaches = next(i for i in items if i["name"] == "Peaches")
        self.assertEqual(peaches["level"], "warning")

        rescue_res = self.client.post(f"/api/items/{peaches['id']}/rescue")
        self.assertEqual(rescue_res.status_code, 200)
        rescued = rescue_res.get_json()["summary"]["rescued"]
        self.assertEqual(rescued["count"], 1)
        self.assertEqual(rescued["total_quantity"], 30.0)

        unit_res = self.client.patch(
            "/api/units/unit-a/temperature",
            data=json.dumps({"temperature": 12.0, "sync_items": True}),
            content_type="application/json",
        )
        self.assertEqual(unit_res.status_code, 200)
        unit_a = next(u for u in unit_res.get_json()["units"] if u["id"] == "unit-a")
        self.assertEqual(unit_a["level"], "danger")
        self.assertTrue(unit_res.get_json()["summary"]["has_alarm"])

    def test_static_assets_state_sync_and_vercel_entrypoint(self) -> None:
        from api.index import app as vercel_app

        self.assertIs(vercel_app, web_app.app)
        css_res = self.client.get("/static/styles.css")
        self.assertEqual(css_res.status_code, 200)
        css_res.close()
        js_res = self.client.get("/static/app.js")
        self.assertEqual(js_res.status_code, 200)
        js_res.close()

        sync_res = self.client.post(
            "/api/state/sync",
            data=json.dumps(
                {
                    "units": [{"id": "unit-a", "name": "Unit A", "location": "Bay", "temperature": 2.0}],
                    "items": [
                        {
                            "id": "sync-1",
                            "name": "Bananas",
                            "quantity": 12,
                            "unit": "kg",
                            "expiry": (date.today() + timedelta(days=8)).isoformat(),
                            "temperature": 2.0,
                            "unit_id": "unit-a",
                        }
                    ],
                    "rescued": {"count": 2, "total_quantity": 40.0, "history": []},
                }
            ),
            content_type="application/json",
        )
        self.assertEqual(sync_res.status_code, 200)
        synced = sync_res.get_json()
        self.assertEqual(synced["summary"]["safe_items_pct"], 100)
        self.assertEqual(synced["summary"]["rescued"]["count"], 2)


if __name__ == "__main__":
    unittest.main()
