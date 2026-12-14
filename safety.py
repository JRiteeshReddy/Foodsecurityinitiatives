"""Core food safety, cold-storage monitoring, and risk-percentage engine.

Evolved directly from the starter Python inventory script:
- Safe storage temperature range: 0.0°C to 5.0°C
- Expiry tracking using datetime.date.today()
- 0-100% Danger (risk) score and 0-100% Safety score per item and per unit
"""

from __future__ import annotations

from datetime import date
from typing import Any

SAFE_TEMP_MIN = 0.0
SAFE_TEMP_MAX = 5.0


def evaluate_item(item: dict[str, Any], today: date | None = None) -> dict[str, Any]:
    """Compute expiry status, temperature check, and 0-100% danger & safety scores."""
    ref_today = today or date.today()
    expiry_raw = item["expiry"]
    expiry_date = (
        expiry_raw
        if isinstance(expiry_raw, date)
        else date.fromisoformat(str(expiry_raw))
    )
    days_left = (expiry_date - ref_today).days
    temp = float(item["temperature"])

    # Temperature check (matching original rule: < 0 or > 5 is unsafe)
    temp_unsafe = temp < SAFE_TEMP_MIN or temp > SAFE_TEMP_MAX
    if temp < SAFE_TEMP_MIN:
        temp_deviation = SAFE_TEMP_MIN - temp
        temp_issue = f"Too cold ({temp:.1f}°C < {SAFE_TEMP_MIN:.0f}°C)"
        # Minimum 35% penalty as soon as temperature leaves 0-5°C, scaling up to 65%
        temp_risk = min(65.0, 35.0 + temp_deviation * 7.5)
    elif temp > SAFE_TEMP_MAX:
        temp_deviation = temp - SAFE_TEMP_MAX
        temp_issue = f"Too warm ({temp:.1f}°C > {SAFE_TEMP_MAX:.0f}°C)"
        temp_risk = min(65.0, 35.0 + temp_deviation * 7.5)
    else:
        temp_issue = f"Optimal ({temp:.1f}°C)"
        temp_risk = 0.0

    # Expiry check
    if days_left < 0:
        expiry_status = "EXPIRED"
        expiry_label = f"EXPIRED ({abs(days_left)}d ago)"
        expiry_risk = 100.0
    elif days_left == 0:
        expiry_status = "EXPIRING_TODAY"
        expiry_label = "Expires today"
        expiry_risk = 55.0
    elif days_left <= 3:
        expiry_status = "EXPIRING_SOON"
        expiry_label = f"{days_left} days left"
        expiry_risk = 42.0 - (days_left - 1) * 7.0
    elif days_left <= 7:
        expiry_status = "WATCH"
        expiry_label = f"{days_left} days left"
        expiry_risk = 20.0 - (days_left - 4) * 3.0
    else:
        expiry_status = "FRESH"
        expiry_label = f"{days_left} days left"
        expiry_risk = 0.0

    if days_left < 0:
        danger_pct = 100
    else:
        danger_pct = min(100, round(temp_risk + expiry_risk))

    safety_pct = 100 - danger_pct

    if danger_pct >= 60 or days_left < 0:
        level = "danger"
        status_text = "CRITICAL / UNSAFE"
    elif danger_pct >= 25 or temp_unsafe:
        level = "warning"
        status_text = "WARNING"
    else:
        level = "safe"
        status_text = "SAFE"

    warnings: list[str] = []
    if days_left < 0:
        warnings.append(f"CRITICAL: {item['name']} is EXPIRED ({abs(days_left)} day(s) past expiry)!")
    elif days_left == 0:
        warnings.append(f"WARNING: {item['name']} expires today!")
    elif days_left <= 3:
        warnings.append(f"WARNING: {item['name']} expires in {days_left} day(s) — prioritize redistribution.")

    if temp_unsafe:
        warnings.append(f"WARNING: {item['name']} temperature is unsafe ({temp:.1f}°C; safe is 0–5°C)!")

    return {
        **item,
        "expiry": expiry_date.isoformat(),
        "temperature": round(temp, 1),
        "days_left": days_left,
        "expiry_status": expiry_status,
        "expiry_label": expiry_label,
        "temp_unsafe": temp_unsafe,
        "temp_issue": temp_issue,
        "danger_pct": danger_pct,
        "safety_pct": safety_pct,
        "level": level,
        "status_text": status_text,
        "warnings": warnings,
    }


def evaluate_unit(
    unit: dict[str, Any], evaluated_items: list[dict[str, Any]]
) -> dict[str, Any]:
    """Calculate a 0-100% danger & safety score for a cold storage unit."""
    unit_items = [i for i in evaluated_items if i.get("unit_id") == unit["id"]]
    unit_temp = float(unit["temperature"])
    temp_unsafe = unit_temp < SAFE_TEMP_MIN or unit_temp > SAFE_TEMP_MAX

    if unit_temp < SAFE_TEMP_MIN:
        unit_temp_risk = min(100.0, 40.0 + (SAFE_TEMP_MIN - unit_temp) * 10.0)
    elif unit_temp > SAFE_TEMP_MAX:
        unit_temp_risk = min(100.0, 40.0 + (unit_temp - SAFE_TEMP_MAX) * 10.0)
    else:
        unit_temp_risk = 0.0

    if unit_items:
        avg_item_danger = sum(i["danger_pct"] for i in unit_items) / len(unit_items)
        max_item_danger = max(i["danger_pct"] for i in unit_items)
        # Blend average item risk, worst item, and unit chamber temperature risk
        blended_item_risk = 0.65 * avg_item_danger + 0.35 * max_item_danger
        danger_pct = min(100, round(max(unit_temp_risk, 0.55 * blended_item_risk + 0.45 * unit_temp_risk if temp_unsafe else blended_item_risk)))
    else:
        danger_pct = min(100, round(unit_temp_risk))

    safety_pct = 100 - danger_pct
    if danger_pct >= 60:
        level = "danger"
    elif danger_pct >= 25 or temp_unsafe:
        level = "warning"
    else:
        level = "safe"

    warnings: list[str] = []
    if temp_unsafe:
        warnings.append(
            f"CHAMBER ALERT: {unit['name']} is at {unit_temp:.1f}°C (outside 0–5°C safe range)!"
        )

    return {
        **unit,
        "temperature": round(unit_temp, 1),
        "temp_unsafe": temp_unsafe,
        "item_count": len(unit_items),
        "danger_pct": danger_pct,
        "safety_pct": safety_pct,
        "level": level,
        "warnings": warnings,
    }


def evaluate_dashboard(
    raw_items: list[dict[str, Any]],
    raw_units: list[dict[str, Any]],
    rescued_stats: dict[str, Any] | None = None,
    today: date | None = None,
) -> dict[str, Any]:
    """Evaluate all items, cold storage units, overall food safety %, and alerts."""
    evaluated_items = [evaluate_item(item, today=today) for item in raw_items]
    evaluated_units = [evaluate_unit(unit, evaluated_items) for unit in raw_units]

    total_items = len(evaluated_items)
    safe_count = sum(1 for i in evaluated_items if i["level"] == "safe")
    warning_count = sum(1 for i in evaluated_items if i["level"] == "warning")
    danger_count = sum(1 for i in evaluated_items if i["level"] == "danger")

    if total_items > 0:
        # Percentage of food items currently in Safe condition
        safe_items_pct = round((safe_count / total_items) * 100)
        avg_safety_pct = round(sum(i["safety_pct"] for i in evaluated_items) / total_items)
        avg_danger_pct = 100 - avg_safety_pct
    else:
        safe_items_pct = 100
        avg_safety_pct = 100
        avg_danger_pct = 0

    alerts: list[dict[str, str]] = []
    for unit in evaluated_units:
        for msg in unit["warnings"]:
            alerts.append({"severity": unit["level"], "source": unit["name"], "message": msg})

    for item in evaluated_items:
        for msg in item["warnings"]:
            alerts.append({"severity": item["level"], "source": item["name"], "message": msg})

    has_alarm = len(alerts) > 0
    overall_level = (
        "danger"
        if any(a["severity"] == "danger" for a in alerts)
        else ("warning" if alerts else "safe")
    )

    return {
        "today": (today or date.today()).isoformat(),
        "safe_temp_range": {"min": SAFE_TEMP_MIN, "max": SAFE_TEMP_MAX},
        "summary": {
            "total_items": total_items,
            "safe_count": safe_count,
            "warning_count": warning_count,
            "danger_count": danger_count,
            "safe_items_pct": safe_items_pct,
            "unsafe_items_pct": 100 - safe_items_pct if total_items > 0 else 0,
            "avg_safety_pct": avg_safety_pct,
            "avg_danger_pct": avg_danger_pct,
            "overall_level": overall_level,
            "has_alarm": has_alarm,
            "rescued": rescued_stats or {"count": 0, "total_quantity": 0.0, "history": []},
        },
        "units": evaluated_units,
        "items": evaluated_items,
        "alerts": alerts,
    }
