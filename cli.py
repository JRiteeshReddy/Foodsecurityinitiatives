"""Terminal CLI compatible with the Cold Storage Web Dashboard."""

from __future__ import annotations

import uuid
from datetime import date

from app import load_state, save_state
from safety import evaluate_dashboard, evaluate_item


def add_item() -> None:
    name = input("Food name: ").strip()
    quantity = float(input("Quantity: "))
    unit = input("Unit (kg, boxes, liters): ").strip() or "kg"
    expiry = input("Expiry date (YYYY-MM-DD): ").strip()
    date.fromisoformat(expiry)
    temperature = float(input("Storage temperature °C: "))

    state = load_state()
    print("Available units:")
    for idx, u in enumerate(state["units"], start=1):
        print(f"  {idx}. {u['name']} ({u['temperature']}°C)")
    unit_choice = input("Select unit number [1]: ").strip() or "1"
    unit_idx = max(0, min(len(state["units"]) - 1, int(unit_choice) - 1))

    state["items"].append(
        {
            "id": uuid.uuid4().hex[:8],
            "name": name,
            "quantity": quantity,
            "unit": unit,
            "expiry": expiry,
            "temperature": temperature,
            "unit_id": state["units"][unit_idx]["id"],
        }
    )
    save_state(state)
    print("Item added successfully.\n")


def view_inventory() -> None:
    state = load_state()
    if not state["items"]:
        print("Inventory is empty.\n")
        return

    dashboard = evaluate_dashboard(state["items"], state["units"], state["rescued"])
    s = dashboard["summary"]
    print(f"\nOverall Food Safety: {s['safe_items_pct']}% safe ({s['avg_safety_pct']}% avg safety score | {s['avg_danger_pct']}% avg danger)")
    for raw in state["items"]:
        item = evaluate_item(raw)
        print(
            f"""
Food: {item['name']}
Quantity: {item['quantity']} {item['unit']}
Expiry: {item['expiry']} ({item['expiry_label']})
Temperature: {item['temperature']}°C ({item['temp_issue']})
Safety: {item['safety_pct']}% | Danger: {item['danger_pct']}% [{item['status_text']}]
-------------------------"""
        )


def check_temperature() -> None:
    state = load_state()
    dashboard = evaluate_dashboard(state["items"], state["units"], state["rescued"])
    if not dashboard["alerts"]:
        print("All cold storage units and food items are within safe limits (0–5°C).\n")
        return
    for alert in dashboard["alerts"]:
        print(alert["message"])
    print()


def main() -> None:
    while True:
        print("1. Add food")
        print("2. View inventory & safety %")
        print("3. Check temperatures & alerts")
        print("4. Exit")

        choice = input("Choose an option: ").strip()
        if choice == "1":
            add_item()
        elif choice == "2":
            view_inventory()
        elif choice == "3":
            check_temperature()
        elif choice == "4":
            break
        else:
            print("Invalid choice.\n")


if __name__ == "__main__":
    main()
