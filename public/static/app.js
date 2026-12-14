const SAFE_MIN = 0;
const SAFE_MAX = 5;
const RING_CIRCUMFERENCE = 2 * Math.PI * 50;
const STORAGE_KEY = "coldguard_state_v1";

let dashboardState = null;
let currentFilter = "all";
let lastAlertSignature = "";
let alarmSilenced = false;

class AlarmAudioEngine {
  constructor() {
    this.enabled = true;
    this.ctx = null;
    this.timerId = null;
    this.isPlaying = false;
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  playToneBurst(urgent = true) {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== "running") return;

    const now = ctx.currentTime;
    const freqs = urgent ? [880, 660, 880] : [740, 587];
    freqs.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = urgent ? "sawtooth" : "triangle";
      osc.frequency.setValueAtTime(freq, now + idx * 0.16);

      gain.gain.setValueAtTime(0.001, now + idx * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.1, now + idx * 0.16 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.16 + 0.14);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.16);
      osc.stop(now + idx * 0.16 + 0.15);
    });
  }

  startLoop(urgent = true) {
    if (!this.enabled) return;
    this.stopLoop();
    this.isPlaying = true;
    this.playToneBurst(urgent);
    this.timerId = window.setInterval(() => {
      if (this.enabled && this.isPlaying) {
        this.playToneBurst(urgent);
      }
    }, 2600);
    updateAlarmButtons();
  }

  stopLoop() {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    this.isPlaying = false;
    updateAlarmButtons();
  }
}

const alarmAudio = new AlarmAudioEngine();

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function updateAlarmButtons() {
  const toggleBtn = document.getElementById("toggleAlarmBtn");
  const label = document.getElementById("alarmLabel");
  const dot = document.getElementById("alarmDot");
  const silenceBtn = document.getElementById("silenceBtn");

  if (alarmAudio.enabled) {
    label.textContent = "Sound: ON";
    dot.classList.remove("muted");
    toggleBtn.setAttribute("aria-pressed", "true");
  } else {
    label.textContent = "Sound: MUTED";
    dot.classList.add("muted");
    toggleBtn.setAttribute("aria-pressed", "false");
  }

  if (alarmAudio.isPlaying) {
    dot.classList.add("ringing");
    silenceBtn.classList.remove("hidden");
  } else {
    dot.classList.remove("ringing");
    silenceBtn.classList.add("hidden");
  }
}

function computeClientPreview(expiryStr, tempVal) {
  if (!expiryStr || Number.isNaN(tempVal)) {
    return { danger: 0, safety: 100, label: "Enter valid values" };
  }
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const exp = new Date(`${expiryStr}T00:00:00`);
  const daysLeft = Math.round((exp - today) / (1000 * 60 * 60 * 24));

  let tempRisk = 0;
  if (tempVal < SAFE_MIN) {
    tempRisk = Math.min(65, 35 + (SAFE_MIN - tempVal) * 7.5);
  } else if (tempVal > SAFE_MAX) {
    tempRisk = Math.min(65, 35 + (tempVal - SAFE_MAX) * 7.5);
  }

  let expiryRisk = 0;
  if (daysLeft < 0) expiryRisk = 100;
  else if (daysLeft === 0) expiryRisk = 55;
  else if (daysLeft <= 3) expiryRisk = 42 - (daysLeft - 1) * 7;
  else if (daysLeft <= 7) expiryRisk = 20 - (daysLeft - 4) * 3;

  const danger = daysLeft < 0 ? 100 : Math.min(100, Math.round(tempRisk + expiryRisk));
  const safety = 100 - danger;
  const tag = danger >= 60 ? "DANGER" : danger >= 25 ? "WARNING" : "SAFE";
  return { danger, safety, label: `${tag} · ${safety}% safe` };
}

function updateLivePreview() {
  const expiryStr = document.getElementById("foodExpiry").value;
  const tempVal = parseFloat(document.getElementById("foodTemp").value);
  const preview = computeClientPreview(expiryStr, tempVal);
  const el = document.getElementById("previewText");
  el.textContent = preview.label;
  el.style.color =
    preview.danger >= 60 ? "var(--danger)" : preview.danger >= 25 ? "var(--warning)" : "var(--safe)";
}

async function apiRequest(url, options = {}) {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || "Request failed");
  }
  return data;
}

function renderSummary(data) {
  const s = data.summary;
  const safePct = s.safe_items_pct;
  const unsafePct = s.unsafe_items_pct;

  document.getElementById("safeItemsPct").textContent = `${safePct}%`;
  document.getElementById("barSafe").style.width = `${safePct}%`;
  document.getElementById("barUnsafe").style.width = `${unsafePct}%`;

  const ring = document.getElementById("safetyRing");
  ring.style.strokeDashoffset = RING_CIRCUMFERENCE * (1 - safePct / 100);
  ring.style.stroke =
    s.overall_level === "danger"
      ? "var(--danger)"
      : s.overall_level === "warning"
      ? "var(--warning)"
      : "var(--safe)";

  const badge = document.getElementById("overallBadge");
  badge.className = `pill pill-${s.overall_level}`;
  badge.textContent =
    s.overall_level === "danger"
      ? "UNSAFE ITEMS"
      : s.overall_level === "warning"
      ? "NEEDS ATTENTION"
      : "ALL SAFE";

  document.getElementById("safetySummaryLine").textContent =
    `${s.safe_count} of ${s.total_items} items safe • Avg safety score: ${s.avg_safety_pct}%`;

  document.getElementById("safeCount").textContent = s.safe_count;
  document.getElementById("warningCount").textContent = s.warning_count;
  document.getElementById("dangerCount").textContent = s.danger_count;
  document.getElementById("rescuedCount").textContent = s.rescued.count;
  document.getElementById("rescuedQty").textContent = `${s.rescued.total_quantity} units`;

  // Update filter tab counts
  const counts = { all: s.total_items, safe: s.safe_count, warning: s.warning_count, danger: s.danger_count };
  document.querySelectorAll(".filter-btn").forEach((btn) => {
    const key = btn.dataset.filter;
    const labelMap = { all: "All", safe: "Safe", warning: "Warning", danger: "Danger" };
    btn.textContent = `${labelMap[key]} (${counts[key]})`;
  });
}

async function setUnitTemperature(unitId, nextTemp) {
  const clamped = Math.max(-5, Math.min(15, Math.round(nextTemp * 2) / 2));
  const updated = await apiRequest(`/api/units/${unitId}/temperature`, {
    method: "PATCH",
    body: JSON.stringify({ temperature: clamped, sync_items: true }),
  });
  applyDashboard(updated);
}

function renderUnits(data) {
  const grid = document.getElementById("unitsGrid");
  const select = document.getElementById("foodUnitId");
  const previousUnitSelection = select.value;

  grid.innerHTML = data.units
    .map((u) => {
      const tempColor = u.temp_unsafe ? "var(--danger)" : "var(--safe)";
      const shortName = u.name.split("—")[0].trim();
      const subtitle = u.name.includes("—") ? u.name.split("—")[1].trim() : u.location;
      return `
      <article class="unit-card level-${escapeHtml(u.level)}">
        <div class="unit-top">
          <span class="unit-name">${escapeHtml(shortName)}</span>
          <span class="pill pill-${escapeHtml(u.level)}">${u.danger_pct}% Risk</span>
        </div>
        <div class="unit-meta">${escapeHtml(subtitle)} • ${u.item_count} item(s)</div>
        <div class="unit-temp-row">
          <span class="unit-temp" style="color:${tempColor}">${u.temperature.toFixed(1)}°C</span>
          <div class="unit-steppers">
            <button class="btn btn-xs btn-outline" type="button" data-step-unit="${escapeHtml(u.id)}" data-delta="-1" aria-label="Cool ${escapeHtml(shortName)}">-1°</button>
            <button class="btn btn-xs btn-outline" type="button" data-step-unit="${escapeHtml(u.id)}" data-delta="1" aria-label="Warm ${escapeHtml(shortName)}">+1°</button>
          </div>
        </div>
        <input
          class="unit-slider"
          type="range"
          min="-5"
          max="15"
          step="0.5"
          value="${u.temperature}"
          aria-label="Set temperature for ${escapeHtml(u.name)}"
          data-unit-slider="${escapeHtml(u.id)}"
        />
      </article>
    `;
    })
    .join("");

  select.innerHTML = data.units
    .map((u) => `<option value="${escapeHtml(u.id)}">${escapeHtml(u.name)} (${u.temperature.toFixed(1)}°C)</option>`)
    .join("");

  if (previousUnitSelection && data.units.some((u) => u.id === previousUnitSelection)) {
    select.value = previousUnitSelection;
  }

  grid.querySelectorAll("[data-step-unit]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      alarmAudio.ensureContext();
      const unit = data.units.find((u) => u.id === btn.dataset.stepUnit);
      if (!unit) return;
      await setUnitTemperature(unit.id, unit.temperature + Number(btn.dataset.delta));
    });
  });

  grid.querySelectorAll("input[data-unit-slider]").forEach((slider) => {
    slider.addEventListener("input", (e) => {
      const card = e.target.closest(".unit-card");
      const tempEl = card.querySelector(".unit-temp");
      const val = parseFloat(e.target.value);
      tempEl.textContent = `${val.toFixed(1)}°C`;
      tempEl.style.color = val < SAFE_MIN || val > SAFE_MAX ? "var(--danger)" : "var(--safe)";
    });

    slider.addEventListener("change", async (e) => {
      alarmAudio.ensureContext();
      await setUnitTemperature(e.target.dataset.unitSlider, parseFloat(e.target.value));
    });
  });
}

function renderTable(data) {
  const unitMap = Object.fromEntries(data.units.map((u) => [u.id, u.name.split("—")[0].trim()]));
  const rank = { danger: 0, warning: 1, safe: 2 };
  const sorted = [...data.items].sort((a, b) => (rank[a.level] ?? 9) - (rank[b.level] ?? 9));
  const items =
    currentFilter === "all" ? sorted : sorted.filter((i) => i.level === currentFilter);

  const tbody = document.getElementById("inventoryBody");
  const emptyState = document.getElementById("emptyState");

  if (!items.length) {
    tbody.innerHTML = "";
    emptyState.classList.remove("hidden");
    return;
  }

  emptyState.classList.add("hidden");
  tbody.innerHTML = items
    .map((item) => {
      const unitName = unitMap[item.unit_id] || item.unit_id;
      const canRescue = item.level !== "safe" && item.days_left >= 0;
      const tempNote = item.temp_unsafe ? "Unsafe (0–5°C)" : "Safe";
      return `
      <tr class="row-${escapeHtml(item.level)}">
        <td>
          <div class="food-title">${escapeHtml(item.name)}</div>
          <div class="sub-text">${item.quantity} ${escapeHtml(item.unit)}</div>
        </td>
        <td>${escapeHtml(unitName)}</td>
        <td>
          <strong style="color:${item.temp_unsafe ? "var(--danger)" : "var(--safe)"}">${item.temperature.toFixed(1)}°C</strong>
          <div class="sub-text">${tempNote}</div>
        </td>
        <td>
          <div>${escapeHtml(item.expiry_label)}</div>
          <div class="sub-text">${escapeHtml(item.expiry)}</div>
        </td>
        <td>
          <div><strong>${item.safety_pct}%</strong> Safe <span class="sub-text">(${item.danger_pct}% risk)</span></div>
          <div class="meter-track">
            <div class="meter-fill meter-${escapeHtml(item.level)}" style="width:${item.safety_pct}%"></div>
          </div>
        </td>
        <td>
          <div class="action-group">
            ${
              canRescue
                ? `<button class="btn btn-xs btn-subtle" type="button" data-rescue="${escapeHtml(item.id)}" title="Redistribute before spoilage">Rescue</button>`
                : ""
            }
            ${
              item.temp_unsafe
                ? `<button class="btn btn-xs btn-outline" type="button" data-cool="${escapeHtml(item.id)}" title="Reset item temperature to 3.0°C">Cool to 3°C</button>`
                : ""
            }
            <button class="btn btn-xs btn-danger-soft" type="button" data-delete="${escapeHtml(item.id)}">Delete</button>
          </div>
        </td>
      </tr>
    `;
    })
    .join("");

  tbody.querySelectorAll("[data-delete]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      alarmAudio.ensureContext();
      const updated = await apiRequest(`/api/items/${btn.dataset.delete}`, { method: "DELETE" });
      applyDashboard(updated);
    });
  });

  tbody.querySelectorAll("[data-rescue]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      alarmAudio.ensureContext();
      const updated = await apiRequest(`/api/items/${btn.dataset.rescue}/rescue`, { method: "POST" });
      applyDashboard(updated);
    });
  });

  tbody.querySelectorAll("[data-cool]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      alarmAudio.ensureContext();
      const updated = await apiRequest(`/api/items/${btn.dataset.cool}`, {
        method: "PATCH",
        body: JSON.stringify({ temperature: 3.0 }),
      });
      applyDashboard(updated);
    });
  });
}

function renderAlertsAndAlarm(data) {
  const card = document.getElementById("alertsCard");
  const badge = document.getElementById("alertStatusBadge");
  const headline = document.getElementById("alertHeadline");
  const list = document.getElementById("alertList");
  const cardSilenceBtn = document.getElementById("bannerSilenceBtn");

  const alerts = data.alerts || [];
  const signature = alerts.map((a) => `${a.severity}:${a.message}`).join("|");

  card.classList.remove("state-warning", "state-danger");

  if (!alerts.length) {
    badge.className = "pill pill-safe";
    badge.textContent = "NO ALERTS";
    headline.textContent = "All cold storage conditions look good";
    list.innerHTML =
      '<li class="alert-empty">All items are inside the 0–5°C safe range and not near expiry.</li>';
    cardSilenceBtn.classList.add("hidden");
    lastAlertSignature = "";
    alarmSilenced = false;
    alarmAudio.stopLoop();
    return;
  }

  const hasDanger = alerts.some((a) => a.severity === "danger");
  card.classList.add(hasDanger ? "state-danger" : "state-warning");
  badge.className = `pill ${hasDanger ? "pill-danger" : "pill-warning"}`;
  badge.textContent = hasDanger ? "ALARM ACTIVE" : "WARNING";
  headline.textContent = `${alerts.length} food safety issue(s) detected`;

  list.innerHTML =
    alerts
      .slice(0, 4)
      .map((a) => `<li>${escapeHtml(a.message)}</li>`)
      .join("") + (alerts.length > 4 ? `<li class="sub-text">+${alerts.length - 4} more alert(s)</li>` : "");

  if (signature !== lastAlertSignature) {
    alarmSilenced = false;
    lastAlertSignature = signature;
  }

  if (!alarmSilenced && alarmAudio.enabled) {
    alarmAudio.startLoop(hasDanger);
    cardSilenceBtn.classList.remove("hidden");
  } else {
    alarmAudio.stopLoop();
    cardSilenceBtn.classList.add("hidden");
  }
}

function saveClientCache(data) {
  if (!data || !data.is_ephemeral || !data.raw_state) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data.raw_state));
  } catch (_) {}
}

function applyDashboard(data) {
  dashboardState = data;
  saveClientCache(data);
  renderSummary(data);
  renderUnits(data);
  renderTable(data);
  renderAlertsAndAlarm(data);
}

async function init() {
  const defaultExpiry = new Date();
  defaultExpiry.setDate(defaultExpiry.getDate() + 7);
  document.getElementById("foodExpiry").value = defaultExpiry.toISOString().slice(0, 10);
  updateLivePreview();

  const unlock = () => alarmAudio.ensureContext();
  window.addEventListener("pointerdown", unlock, { once: true });
  window.addEventListener("keydown", unlock, { once: true });

  // How It Works modal
  const howModal = document.getElementById("howModal");
  document.getElementById("howItWorksBtn").addEventListener("click", () => {
    howModal.classList.remove("hidden");
  });
  document.getElementById("closeHowModal").addEventListener("click", () => {
    howModal.classList.add("hidden");
  });
  howModal.addEventListener("click", (e) => {
    if (e.target === howModal) howModal.classList.add("hidden");
  });

  document.getElementById("foodExpiry").addEventListener("input", updateLivePreview);
  document.getElementById("foodTemp").addEventListener("input", updateLivePreview);

  document.getElementById("foodUnitId").addEventListener("change", (e) => {
    if (!dashboardState) return;
    const unit = dashboardState.units.find((u) => u.id === e.target.value);
    if (unit) {
      document.getElementById("foodTemp").value = unit.temperature;
      updateLivePreview();
    }
  });

  document.getElementById("addItemForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    alarmAudio.ensureContext();
    const errorBox = document.getElementById("formError");
    errorBox.classList.add("hidden");

    const payload = {
      name: document.getElementById("foodName").value.trim(),
      quantity: parseFloat(document.getElementById("foodQty").value),
      unit: document.getElementById("foodUnit").value,
      unit_id: document.getElementById("foodUnitId").value,
      expiry: document.getElementById("foodExpiry").value,
      temperature: parseFloat(document.getElementById("foodTemp").value),
    };

    try {
      const updated = await apiRequest("/api/items", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      document.getElementById("foodName").value = "";
      applyDashboard(updated);
    } catch (err) {
      errorBox.textContent = err.message;
      errorBox.classList.remove("hidden");
    }
  });

  document.querySelectorAll(".filter-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".filter-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      currentFilter = btn.dataset.filter;
      if (dashboardState) renderTable(dashboardState);
    });
  });

  document.querySelectorAll("[data-demo]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      alarmAudio.ensureContext();
      const updated = await apiRequest("/api/demo/reset", {
        method: "POST",
        body: JSON.stringify({ mode: btn.dataset.demo }),
      });
      applyDashboard(updated);
    });
  });

  document.getElementById("toggleAlarmBtn").addEventListener("click", () => {
    alarmAudio.ensureContext();
    alarmAudio.enabled = !alarmAudio.enabled;
    if (!alarmAudio.enabled) {
      alarmAudio.stopLoop();
    } else if (dashboardState && dashboardState.alerts.length > 0 && !alarmSilenced) {
      const hasDanger = dashboardState.alerts.some((a) => a.severity === "danger");
      alarmAudio.startLoop(hasDanger);
    }
    updateAlarmButtons();
  });

  const silenceHandler = () => {
    alarmSilenced = true;
    alarmAudio.stopLoop();
    document.getElementById("bannerSilenceBtn").classList.add("hidden");
  };
  document.getElementById("silenceBtn").addEventListener("click", silenceHandler);
  document.getElementById("bannerSilenceBtn").addEventListener("click", silenceHandler);

  document.getElementById("testAlarmBtn").addEventListener("click", () => {
    alarmAudio.ensureContext();
    const prevEnabled = alarmAudio.enabled;
    alarmAudio.enabled = true;
    alarmAudio.playToneBurst(true);
    alarmAudio.enabled = prevEnabled;
    updateAlarmButtons();
  });

  let initial = await apiRequest("/api/dashboard");
  if (initial.is_ephemeral) {
    try {
      const cached = localStorage.getItem(STORAGE_KEY);
      if (cached) {
        initial = await apiRequest("/api/state/sync", {
          method: "POST",
          body: cached,
        });
      }
    } catch (_) {}
  }
  applyDashboard(initial);
}

init().catch((err) => console.error("Failed to initialize ColdGuard:", err));
