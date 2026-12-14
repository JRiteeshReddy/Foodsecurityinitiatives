"""Flask web server for the Food Security & Cold Storage Monitoring System."""

from __future__ import annotations

import json
import os
import tempfile
import uuid
from datetime import date, timedelta
from pathlib import Path
from typing import Any

from flask import Flask, jsonify, render_template, request

from safety import evaluate_dashboard

BASE_DIR = Path(__file__).resolve().parent
IS_VERCEL = bool(os.environ.get("VERCEL") or os.environ.get("VERCEL_ENV"))
DATA_FILE = (
    Path(tempfile.gettempdir()) / "coldguard_inventory.json"
    if IS_VERCEL
    else BASE_DIR / "data" / "inventory.json"
)

app = Flask(
    __name__,
    template_folder=str(BASE_DIR / "templates"),
    static_folder=str(BASE_DIR / "public" / "static"),
    static_url_path="/static",
)


def default_units() -> list[dict[str, Any]]:
    return [
        {"id": "unit-a", "name": "Unit A — Produce Hub", "location": "North Bay", "temperature": 3.0},
        {"id": "unit-b", "name": "Unit B — Dairy & Protein", "location": "Central Block", "temperature": 2.5},
        {"id": "unit-c", "name": "Unit C — Community Reserve", "location": "South Solar", "temperature": 4.0},
    ]


def build_demo_items(today: date | None = None) -> list[dict[str, Any]]:
    ref = today or date.today()
    return [
        {
            "id": "demo-1",
            "name": "Tomatoes",
            "quantity": 120.0,
            "unit": "kg",
            "expiry": (ref + timedelta(days=12)).isoformat(),
            "temperature": 3.0,
            "unit_id": "unit-a",
        },
        {
            "id": "demo-2",
            "name": "Fresh Milk",
            "quantity": 80.0,
            "unit": "liters",
            "expiry": (ref + timedelta(days=2)).isoformat(),
            "temperature": 2.5,
            "unit_id": "unit-b",
        },
        {
            "id": "demo-3",
            "name": "Spinach Crates",
            "quantity": 35.0,
            "unit": "boxes",
            "expiry": (ref + timedelta(days=5)).isoformat(),
            "temperature": 4.0,
            "unit_id": "unit-c",
        },
        {
            "id": "demo-4",
            "name": "Yogurt Packs",
            "quantity": 45.0,
            "unit": "boxes",
            "expiry": (ref + timedelta(days=9)).isoformat(),
            "temperature": 7.5,
            "unit_id": "unit-b",
        },
    ]


def load_state() -> dict[str, Any]:
    if not DATA_FILE.exists():
        state = {
            "units": default_units(),
            "items": build_demo_items(),
            "rescued": {"count": 0, "total_quantity": 0.0, "history": []},
        }
        save_state(state)
        return state

    with DATA_FILE.open("r", encoding="utf-8") as f:
        data = json.load(f)

    if "units" not in data:
        data["units"] = default_units()
    if "items" not in data:
        data["items"] = []
    if "rescued" not in data:
        data["rescued"] = {"count": 0, "total_quantity": 0.0, "history": []}
    return data


def save_state(state: dict[str, Any]) -> None:
    DATA_FILE.parent.mkdir(parents=True, exist_ok=True)
    with DATA_FILE.open("w", encoding="utf-8") as f:
        json.dump(state, f, indent=2)


def dashboard_response(state: dict[str, Any]) -> dict[str, Any]:
    result = evaluate_dashboard(
        raw_items=state["items"],
        raw_units=state["units"],
        rescued_stats=state["rescued"],
    )
    result["is_ephemeral"] = IS_VERCEL
    result["raw_state"] = {
        "units": state["units"],
        "items": state["items"],
        "rescued": state["rescued"],
    }
    return result


@app.route("/")
def index() -> str:
    return render_template("index.html")


@app.route("/api/dashboard", methods=["GET"])
def get_dashboard():
    state = load_state()
    return jsonify(dashboard_response(state))


@app.route("/api/items", methods=["POST"])
def add_item():
    payload = request.get_json(silent=True) or {}
    name = str(payload.get("name", "")).strip()
    unit = str(payload.get("unit", "kg")).strip() or "kg"
    expiry = str(payload.get("expiry", "")).strip()
    unit_id = str(payload.get("unit_id", "unit-a")).strip() or "unit-a"

    if not name:
        return jsonify({"error": "Food name is required."}), 400
    try:
        quantity = float(payload.get("quantity", 0))
        if quantity <= 0:
            return jsonify({"error": "Quantity must be greater than 0."}), 400
    except (TypeError, ValueError):
        return jsonify({"error": "Quantity must be a valid number."}), 400

    try:
        date.fromisoformat(expiry)
    except ValueError:
        return jsonify({"error": "Expiry date must use YYYY-MM-DD format."}), 400

    try:
        temperature = float(payload.get("temperature"))
    except (TypeError, ValueError):
        return jsonify({"error": "Storage temperature must be a valid number."}), 400

    state = load_state()
    valid_unit_ids = {u["id"] for u in state["units"]}
    if unit_id not in valid_unit_ids:
        unit_id = state["units"][0]["id"]

    new_item = {
        "id": uuid.uuid4().hex[:8],
        "name": name,
        "quantity": quantity,
        "unit": unit,
        "expiry": expiry,
        "temperature": temperature,
        "unit_id": unit_id,
    }
    state["items"].append(new_item)
    save_state(state)
    return jsonify(dashboard_response(state)), 201


@app.route("/api/items/<item_id>", methods=["PATCH"])
def update_item(item_id: str):
    payload = request.get_json(silent=True) or {}
    state = load_state()
    target = next((i for i in state["items"] if i["id"] == item_id), None)
    if not target:
        return jsonify({"error": "Item not found."}), 404

    if "temperature" in payload:
        try:
            target["temperature"] = float(payload["temperature"])
        except (TypeError, ValueError):
            return jsonify({"error": "Temperature must be a valid number."}), 400

    if "expiry" in payload:
        try:
            date.fromisoformat(str(payload["expiry"]))
            target["expiry"] = str(payload["expiry"])
        except ValueError:
            return jsonify({"error": "Expiry date must use YYYY-MM-DD format."}), 400

    save_state(state)
    return jsonify(dashboard_response(state))


@app.route("/api/items/<item_id>", methods=["DELETE"])
def delete_item(item_id: str):
    state = load_state()
    before = len(state["items"])
    state["items"] = [i for i in state["items"] if i["id"] != item_id]
    if len(state["items"]) == before:
        return jsonify({"error": "Item not found."}), 404
    save_state(state)
    return jsonify(dashboard_response(state))


@app.route("/api/items/<item_id>/rescue", methods=["POST"])
def rescue_item(item_id: str):
    """Redistribute an at-risk food item to a community food bank before spoilage."""
    state = load_state()
    target = next((i for i in state["items"] if i["id"] == item_id), None)
    if not target:
        return jsonify({"error": "Item not found."}), 404

    state["items"] = [i for i in state["items"] if i["id"] != item_id]
    rescued = state["rescued"]
    rescued["count"] = int(rescued.get("count", 0)) + 1
    rescued["total_quantity"] = round(
        float(rescued.get("total_quantity", 0.0)) + float(target["quantity"]), 1
    )
    history = rescued.get("history", [])
    history.insert(
        0,
        {
            "name": target["name"],
            "quantity": target["quantity"],
            "unit": target["unit"],
            "rescued_on": date.today().isoformat(),
        },
    )
    rescued["history"] = history[:8]
    save_state(state)
    return jsonify(dashboard_response(state))


@app.route("/api/units/<unit_id>/temperature", methods=["PATCH"])
def update_unit_temperature(unit_id: str):
    payload = request.get_json(silent=True) or {}
    try:
        temperature = float(payload.get("temperature"))
    except (TypeError, ValueError):
        return jsonify({"error": "Temperature must be a valid number."}), 400

    state = load_state()
    unit = next((u for u in state["units"] if u["id"] == unit_id), None)
    if not unit:
        return jsonify({"error": "Cold storage unit not found."}), 404

    unit["temperature"] = temperature
    # Sync chamber temperature to items stored inside this unit
    if payload.get("sync_items", True):
        for item in state["items"]:
            if item.get("unit_id") == unit_id:
                item["temperature"] = temperature

    save_state(state)
    return jsonify(dashboard_response(state))


@app.route("/api/demo/reset", methods=["POST"])
def reset_demo():
    mode = (request.get_json(silent=True) or {}).get("mode", "mixed")
    units = default_units()
    items = build_demo_items()

    if mode == "safe":
        for u in units:
            u["temperature"] = 2.5
        for item in items:
            item["temperature"] = 2.5
            item["expiry"] = (date.today() + timedelta(days=10)).isoformat()
    elif mode == "outage":
        units[1]["temperature"] = 11.0
        for item in items:
            if item["unit_id"] == "unit-b":
                item["temperature"] = 11.0
        items[0]["expiry"] = (date.today() - timedelta(days=1)).isoformat()

    state = {
        "units": units,
        "items": items,
        "rescued": {"count": 0, "total_quantity": 0.0, "history": []},
    }
    save_state(state)
    return jsonify(dashboard_response(state))


@app.route("/api/state/sync", methods=["POST"])
def sync_state():
    """Hydrate ephemeral serverless storage from client state after cold starts."""
    payload = request.get_json(silent=True) or {}
    units = payload.get("units")
    items = payload.get("items")
    rescued = payload.get("rescued")
    if not isinstance(units, list) or not isinstance(items, list):
        return jsonify({"error": "Invalid state payload."}), 400
    state = {
        "units": units or default_units(),
        "items": items,
        "rescued": rescued if isinstance(rescued, dict) else {"count": 0, "total_quantity": 0.0, "history": []},
    }
    save_state(state)
    return jsonify(dashboard_response(state))


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=True)
