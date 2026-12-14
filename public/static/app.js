const SAFE_MIN = 0;
const SAFE_MAX = 5;
const RING_CIRCUMFERENCE = 2 * Math.PI * 50;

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
      gain.gain.exponentialRampToValueAtTime(0.11, now + idx * 0.16 + 0.02);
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
    }, 2400);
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
    label.textContent = "Alarm Sound: ON";
    dot.classList.remove("muted");
    toggleBtn.setAttribute("aria-pressed", "true");
  } else {
    label.textContent = "Alarm Sound: MUTED";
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

function highlightWorkflowStep(stepNumber) {
  document.querySelectorAll(".workflow-step").forEach((el) => {
    el.classList.toggle("active", Number(el.dataset.step) === stepNumber);
  });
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
  const tag = danger >= 60 ? "CRITICAL / UNSAFE" : danger >= 25 ? "WARNING" : "SAFE";
  return { danger, safety, label: `${tag} (${safety}% safe / ${danger}% danger)` };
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
  document.getElementById("legendSafePct").textContent = `${safePct}%`;
  document.getElementById("legendUnsafePct").textContent = `${unsafePct}%`;
  document.getElementById("barSafe").style.width = `${safePct}%`;
  document.getElementById("barUnsafe").style.width = `${unsafePct}%`;

  const ring = document.getElementById("safetyRing");
  const offset = RING_CIRCUMFERENCE * (1 - safePct / 100);
  ring.style.strokeDashoffset = offset;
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
      ? "CRITICAL ALERT — ACTION REQUIRED"
      : s.overall_level === "warning"
      ? "WARNING — CHECK CONDITIONS"
      : "ALL SYSTEMS SAFE";

  document.getElementById("safetySummaryLine").textContent =
    `${s.safe_count} of ${s.total_items} items safe • ${unsafePct}% at-risk or unsafe`;

  document.getElementById("avgSafetyPct").textContent = `${s.avg_safety_pct}%`;
  document.getElementById("avgDangerPct").textContent = `${s.avg_danger_pct}%`;
  document.getElementById("safeCount").textContent = s.safe_count;
  document.getElementById("warningCount").textContent = s.warning_count;
  document.getElementById("dangerCount").textContent = s.danger_count;

  document.getElementById("rescuedCount").textContent = s.rescued.count;
  document.getElementById("rescuedQty").textContent = s.rescued.total_quantity;
}

function renderUnits(data) {
  const grid = document.getElementById("unitsGrid");
  const select = document.getElementById("foodUnitId");
  const previousUnitSelection = select.value;

  grid.innerHTML = data.units
    .map((u) => {
      const tempColor = u.temp_unsafe ? "var(--danger)" : "var(--safe)";
      return `
      <article class="unit-card level-${escapeHtml(u.level)}">
        <div class="unit-head">
          <div>
            <h3>${escapeHtml(u.name)}</h3>
            <div class="unit-loc">${escapeHtml(u.location)} • ${u.item_count} item(s)</div>
          </div>
          <span class="pill pill-${escapeHtml(u.level)}">${u.danger_pct}% DANGER</span>
        </div>

        <div class="unit-metrics">
          <div class="unit-temp" style="color:${tempColor}">${u.temperature.toFixed(1)}°C</div>
          <div class="unit-risk-scores">
            <div><strong>${u.safety_pct}%</strong> Safe</div>
            <div style="color:var(--text-muted)">Safe range: 0–5°C</div>
          </div>
        </div>

        <div class="meter-track">
          <div class="meter-fill meter-${escapeHtml(u.level)}" style="width:${u.danger_pct}%"></div>
        </div>

        <div class="unit-slider-row">
          <span>-5°C</span>
          <input
            type="range"
            min="-5"
            max="15"
            step="0.5"
            value="${u.temperature}"
            aria-label="Set temperature for ${escapeHtml(u.name)}"
            data-unit-slider="${escapeHtml(u.id)}"
          />
          <span>15°C</span>
        </div>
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
      const unitId = e.target.dataset.unitSlider;
      const val = parseFloat(e.target.value);
      try {
        const updated = await apiRequest(`/api/units/${unitId}/temperature`, {
          method: "PATCH",
          body: JSON.stringify({ temperature: val, sync_items: true }),
        });
        applyDashboard(updated, 4);
      } catch (err) {
        console.error(err);
      }
    });
  });
}

function renderTable(data) {
  const unitMap = Object.fromEntries(data.units.map((u) => [u.id, u.name]));
  const items =
    currentFilter === "all"
      ? data.items
      : data.items.filter((i) => i.level === currentFilter);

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
      return `
      <tr class="row-${escapeHtml(item.level)}">
        <td>
          <div class="food-title">${escapeHtml(item.name)}</div>
          <div class="food-qty">${item.quantity} ${escapeHtml(item.unit)}</div>
        </td>
        <td>${escapeHtml(unitName)}</td>
        <td>
          <strong style="color:${item.temp_unsafe ? "var(--danger)" : "var(--safe)"}">${item.temperature.toFixed(1)}°C</strong>
          <div class="food-qty">${escapeHtml(item.temp_issue)}</div>
        </td>
        <td>
          <div>${escapeHtml(item.expiry)}</div>
          <div class="food-qty" style="color:${item.days_left <= 3 ? "var(--danger)" : "var(--text-muted)"}">
            ${escapeHtml(item.expiry_label)}
          </div>
        </td>
        <td class="score-cell">
          <div class="score-labels">
            <span><strong>${item.safety_pct}%</strong> Safe</span>
            <span><strong>${item.danger_pct}%</strong> Risk</span>
          </div>
          <div class="meter-track" style="margin-bottom:0">
            <div class="meter-fill meter-${escapeHtml(item.level)}" style="width:${item.danger_pct}%"></div>
          </div>
        </td>
        <td>
          <span class="pill pill-${escapeHtml(item.level)}">${escapeHtml(item.status_text)}</span>
        </td>
        <td>
          <div class="action-group">
            ${
              canRescue
                ? `<button class="btn btn-xs btn-subtle" type="button" data-rescue="${escapeHtml(item.id)}" title="Redistribute to food bank before spoilage">Rescue</button>`
                : ""
            }
            ${
              item.temp_unsafe
                ? `<button class="btn btn-xs btn-outline" type="button" data-cool="${escapeHtml(item.id)}" title="Restore item to 3.0°C">Cool to 3°C</button>`
                : ""
            }
            <button class="btn btn-xs btn-danger-soft" type="button" data-delete="${escapeHtml(item.id)}">Remove</button>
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
      applyDashboard(updated, 3);
    });
  });

  tbody.querySelectorAll("[data-rescue]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      alarmAudio.ensureContext();
      const updated = await apiRequest(`/api/items/${btn.dataset.rescue}/rescue`, { method: "POST" });
      applyDashboard(updated, 4);
    });
  });

  tbody.querySelectorAll("[data-cool]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      alarmAudio.ensureContext();
      const updated = await apiRequest(`/api/items/${btn.dataset.cool}`, {
        method: "PATCH",
        body: JSON.stringify({ temperature: 3.0 }),
      });
      applyDashboard(updated, 2);
    });
  });
}

function renderAlertsAndAlarm(data) {
  const banner = document.getElementById("alertBanner");
  const list = document.getElementById("alertList");
  const headline = document.getElementById("alertHeadline");

  const alerts = data.alerts || [];
  const signature = alerts.map((a) => `${a.severity}:${a.message}`).join("|");

  if (!alerts.length) {
    banner.classList.add("hidden");
    list.innerHTML = "";
    lastAlertSignature = "";
    alarmSilenced = false;
    alarmAudio.stopLoop();
    return;
  }

  const hasDanger = alerts.some((a) => a.severity === "danger");
  headline.textContent = hasDanger
    ? `CRITICAL ALARM: ${alerts.length} food safety issue(s) require immediate attention!`
    : `WARNING: ${alerts.length} cold storage condition(s) need attention!`;

  list.innerHTML = alerts
    .slice(0, 5)
    .map((a) => `<li>${escapeHtml(a.message)}</li>`)
    .join("") + (alerts.length > 5 ? `<li>...and ${alerts.length - 5} more alert(s)</li>` : "");

  banner.classList.remove("hidden");

  if (signature !== lastAlertSignature) {
    alarmSilenced = false;
    lastAlertSignature = signature;
  }

  if (!alarmSilenced && alarmAudio.enabled) {
    alarmAudio.startLoop(hasDanger);
  } else {
    alarmAudio.stopLoop();
  }
}

const STORAGE_KEY = "coldguard_state_v1";

function saveClientCache(data) {
  if (!data || !data.is_ephemeral || !data.raw_state) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data.raw_state));
  } catch (_) {}
}

function applyDashboard(data, activeStep = 4) {
  dashboardState = data;
  saveClientCache(data);
  highlightWorkflowStep(activeStep);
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

  // Unlock browser Web Audio on the first user gesture
  const unlock = () => alarmAudio.ensureContext();
  window.addEventListener("pointerdown", unlock, { once: true });
  window.addEventListener("keydown", unlock, { once: true });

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
      applyDashboard(updated, 4);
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
      applyDashboard(updated, 4);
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
  applyDashboard(initial, 1);
}

init().catch((err) => console.error("Failed to initialize ColdGuard:", err));
