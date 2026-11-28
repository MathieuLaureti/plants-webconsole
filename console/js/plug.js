import {
  createPlug,
  fetchPlugRuntime,
  listPlugs,
  pingPlugHost,
  setPlugScheduleEnabled,
  updatePlug,
} from "./api.js";

const STORAGE_KEY = "plug_selected_id";

function formatCountdown(totalSeconds) {
  if (totalSeconds == null || Number.isNaN(totalSeconds)) {
    return "--";
  }
  const s = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function formatRuntimeLabel(runtime, secondsUntilChange) {
  const countdown = formatCountdown(secondsUntilChange);
  if (runtime.in_on_phase) {
    return `ON for ${countdown}`;
  }
  if (runtime.schedule_type === "static") {
    return `Activates in ${countdown}`;
  }
  return `Next pulse in ${countdown}`;
}

function timeInputToHhmm(value) {
  if (!value) {
    return "07:00";
  }
  return value.length === 5 ? value : value.slice(0, 5);
}

function hhmmToTimeInput(hhmm) {
  return hhmm || "07:00";
}

function setPowerButtonStyle(btn, scheduleOn) {
  btn.classList.toggle("power-btn-on", scheduleOn);
  btn.classList.toggle("power-btn-off", !scheduleOn);
  btn.setAttribute("aria-pressed", String(scheduleOn));
  btn.title = scheduleOn ? "Schedule on -- click to stop" : "Schedule off -- click to start";
}

function setIndicatorLight(indicator, plugOn) {
  indicator.className = plugOn
    ? "w-2.5 h-2.5 rounded-full bg-amber-400 shadow-[0_0_8px_#fbbf24] shrink-0"
    : "w-2.5 h-2.5 rounded-full bg-slate-500 shrink-0";
}

export function initPlugSchedule() {
  const panel = document.getElementById("plug_schedule_panel");
  const select = document.getElementById("plug_select");
  const addBtn = document.getElementById("plug_add");
  const editBtn = document.getElementById("plug_edit");
  const powerBtn = document.getElementById("plug_power_toggle");
  const runRow = document.getElementById("plug_run_row");
  const countdownEl = document.getElementById("plug_countdown");
  const modeBadge = document.getElementById("plug_mode_badge");
  const indicator = document.getElementById("plug_indicator");
  const statusEl = document.getElementById("plug_status");

  const backdrop = document.getElementById("plug_modal_backdrop");
  const form = document.getElementById("plug_form");
  const modalTitle = document.getElementById("plug_modal_title");
  const formError = document.getElementById("plug_form_error");
  const simplePanel = document.getElementById("plug_form_simple");
  const advancedPanel = document.getElementById("plug_form_advanced");
  const staticPanel = document.getElementById("plug_form_static");
  const timeList = document.getElementById("plug_time_list");
  const timeAddBtn = document.getElementById("plug_time_add");
  const cancelBtn = document.getElementById("plug_form_cancel");
  const pingBtn = document.getElementById("plug_form_ping");

  if (!panel || !select) {
    return;
  }

  let plugs = [];
  let selectedId = sessionStorage.getItem(STORAGE_KEY) || "";
  let editingId = null;
  let lastRuntime = null;
  let countdownSeconds = null;
  let returnFocusEl = null;
  let runtimePollTimer = null;
  let countdownTimer = null;

  function selectedPlug() {
    return plugs.find((p) => String(p.id) === String(selectedId));
  }

  function showError(msg) {
    statusEl.classList.remove("hidden");
    statusEl.textContent = msg;
  }

  function clearError() {
    statusEl.classList.add("hidden");
    statusEl.textContent = "";
  }

  function populateSelect() {
    const prev = select.value;
    select.textContent = "";
    if (plugs.length === 0) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "No plugs";
      select.appendChild(opt);
      selectedId = "";
    } else {
      for (const plug of plugs) {
        const opt = document.createElement("option");
        opt.value = String(plug.id);
        opt.textContent = plug.title;
        select.appendChild(opt);
      }
      if (plugs.some((p) => String(p.id) === String(selectedId))) {
        select.value = String(selectedId);
      } else {
        selectedId = String(plugs[0].id);
        select.value = selectedId;
      }
    }
    sessionStorage.setItem(STORAGE_KEY, selectedId);
    editBtn.disabled = !selectedId;
    powerBtn.disabled = !selectedId;
    if (prev !== select.value) {
      refreshRuntime();
    }
  }

  function applyRuntimeUi() {
    const plug = selectedPlug();
    const enabled = Boolean(plug?.schedule_enabled);
    setPowerButtonStyle(powerBtn, enabled);
    runRow.classList.toggle("hidden", !enabled);
    runRow.classList.toggle("flex", enabled);
    if (modeBadge) {
      modeBadge.textContent = plug?.schedule_type || "--";
    }

    if (!enabled || !lastRuntime) {
      return;
    }

    setIndicatorLight(indicator, Boolean(lastRuntime.plug_on));
    countdownEl.textContent = formatRuntimeLabel(lastRuntime, countdownSeconds);
    if (lastRuntime.error) {
      showError(lastRuntime.error);
    } else {
      clearError();
    }
  }

  async function loadPlugs() {
    try {
      plugs = await listPlugs();
      populateSelect();
      applyRuntimeUi();
    } catch (error) {
      showError(error.message || "Failed to load plugs");
    }
  }

  async function refreshRuntime() {
    if (!selectedId) {
      lastRuntime = null;
      applyRuntimeUi();
      return;
    }
    try {
      lastRuntime = await fetchPlugRuntime(selectedId);
      countdownSeconds = lastRuntime.seconds_until_change;
      applyRuntimeUi();
    } catch (error) {
      showError(error.message || "Runtime unavailable");
    }
  }

  function tickCountdown() {
    const plug = selectedPlug();
    if (!plug?.schedule_enabled || countdownSeconds == null) {
      return;
    }
    if (countdownSeconds <= 0) {
      refreshRuntime();
      return;
    }
    countdownSeconds -= 1;
    applyRuntimeUi();
  }

  function setMode(mode) {
    simplePanel.classList.toggle("hidden", mode !== "simple");
    advancedPanel.classList.toggle("hidden", mode !== "advanced");
    staticPanel.classList.toggle("hidden", mode !== "static");
    form.querySelectorAll('input[name="plug_form_mode"]').forEach((el) => {
      el.checked = el.value === mode;
    });
  }

  function addTimeRow(value = "08:00") {
    const li = document.createElement("li");
    li.className = "flex gap-2 items-center";

    const input = document.createElement("input");
    input.type = "time";
    input.value = value;
    input.setAttribute("aria-label", "Activation time");
    input.className =
      "plug-time-entry focus-ring flex-1 bg-[#0d141e] border border-[#2d3e52] rounded-xl p-2 text-slate-100 text-sm tabular-nums";

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.textContent = "Remove";
    removeBtn.setAttribute("aria-label", "Remove activation time");
    removeBtn.className = "ctrl-btn rounded-xl px-3 min-h-[44px] min-w-[44px] sm:min-h-[38px] text-xs text-rose-300";
    removeBtn.addEventListener("click", () => li.remove());

    li.appendChild(input);
    li.appendChild(removeBtn);
    timeList.appendChild(li);
  }

  function readSimpleSchedule() {
    return {
      morning_time: timeInputToHhmm(document.getElementById("plug_simple_morning").value),
      night_time: timeInputToHhmm(document.getElementById("plug_simple_night").value),
      day_pulse_count: parseInt(document.getElementById("plug_simple_day_count").value, 10),
      night_pulse_count: parseInt(document.getElementById("plug_simple_night_count").value, 10),
      pulse_seconds: parseInt(document.getElementById("plug_simple_pulse").value, 10),
    };
  }

  function readAdvancedSchedule() {
    const times = [...timeList.querySelectorAll(".plug-time-entry")].map((el) =>
      timeInputToHhmm(el.value)
    );
    return {
      pulse_seconds: parseInt(document.getElementById("plug_advanced_pulse").value, 10),
      times,
    };
  }

  function readStaticSchedule() {
    return {
      activate_time: timeInputToHhmm(document.getElementById("plug_static_activate").value),
      deactivate_time: timeInputToHhmm(document.getElementById("plug_static_deactivate").value),
    };
  }

  function readScheduleForMode(mode) {
    if (mode === "simple") {
      return readSimpleSchedule();
    }
    if (mode === "advanced") {
      return readAdvancedSchedule();
    }
    return readStaticSchedule();
  }

  function openModal({ plug = null, triggerEl = null } = {}) {
    returnFocusEl = triggerEl || document.activeElement;
    editingId = plug ? plug.id : null;
    modalTitle.textContent = plug ? "Edit plug" : "New plug";
    formError.classList.add("hidden");
    const hostInput = document.getElementById("plug_form_host");
    hostInput.value = plug?.host || "";
    document.getElementById("plug_form_title").value = plug?.title || "";
    document.getElementById("plug_form_description").value = plug?.description || "";
    const mode = plug?.schedule_type || "simple";
    setMode(mode);
    const schedule = plug?.schedule || {};
    if (mode === "simple") {
      document.getElementById("plug_simple_morning").value = hhmmToTimeInput(
        schedule.morning_time || "07:00"
      );
      document.getElementById("plug_simple_night").value = hhmmToTimeInput(
        schedule.night_time || "20:00"
      );
      document.getElementById("plug_simple_day_count").value = schedule.day_pulse_count ?? 14;
      document.getElementById("plug_simple_night_count").value = schedule.night_pulse_count ?? 4;
      document.getElementById("plug_simple_pulse").value = schedule.pulse_seconds ?? 60;
    } else if (mode === "advanced") {
      document.getElementById("plug_advanced_pulse").value = schedule.pulse_seconds ?? 60;
      timeList.textContent = "";
      const times = schedule.times?.length ? schedule.times : ["08:00", "12:00"];
      times.forEach((t) => addTimeRow(hhmmToTimeInput(t)));
    } else {
      document.getElementById("plug_static_activate").value = hhmmToTimeInput(
        schedule.activate_time || "07:00"
      );
      document.getElementById("plug_static_deactivate").value = hhmmToTimeInput(
        schedule.deactivate_time || "20:00"
      );
    }
    const appMain = document.getElementById("app_main");
    if (appMain) {
      appMain.inert = true;
    }
    backdrop.classList.remove("hidden");
    hostInput.focus();
  }

  function closeModal() {
    backdrop.classList.add("hidden");
    const appMain = document.getElementById("app_main");
    if (appMain) {
      appMain.inert = false;
    }
    editingId = null;
    if (returnFocusEl && typeof returnFocusEl.focus === "function") {
      returnFocusEl.focus();
    }
    returnFocusEl = null;
  }

  form.querySelectorAll('input[name="plug_form_mode"]').forEach((el) => {
    el.addEventListener("change", () => setMode(el.value));
  });

  timeAddBtn.addEventListener("click", () => addTimeRow());
  cancelBtn.addEventListener("click", closeModal);
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) {
      closeModal();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !backdrop.classList.contains("hidden")) {
      closeModal();
    }
  });

  pingBtn.addEventListener("click", async () => {
    const host = document.getElementById("plug_form_host").value.trim();
    if (!host) {
      formError.textContent = "Enter host IP before ping";
      formError.classList.remove("hidden");
      return;
    }
    formError.classList.add("hidden");
    pingBtn.disabled = true;
    pingBtn.textContent = "...";
    try {
      await pingPlugHost(host);
      pingBtn.textContent = "OK";
      setTimeout(() => {
        pingBtn.textContent = "Ping";
      }, 1200);
    } catch (error) {
      formError.textContent = error.message || "Ping failed";
      formError.classList.remove("hidden");
      pingBtn.textContent = "Ping";
    } finally {
      pingBtn.disabled = false;
    }
  });

  addBtn.addEventListener("click", () => {
    timeList.textContent = "";
    addTimeRow("08:00");
    openModal({ triggerEl: addBtn });
  });
  editBtn.addEventListener("click", () => {
    const plug = selectedPlug();
    if (plug) {
      openModal({ plug, triggerEl: editBtn });
    }
  });

  select.addEventListener("change", () => {
    selectedId = select.value;
    sessionStorage.setItem(STORAGE_KEY, selectedId);
    editBtn.disabled = !selectedId;
    powerBtn.disabled = !selectedId;
    refreshRuntime();
  });

  powerBtn.addEventListener("click", async () => {
    const plug = selectedPlug();
    if (!plug) {
      return;
    }
    powerBtn.disabled = true;
    try {
      const enabled = !plug.schedule_enabled;
      await setPlugScheduleEnabled(plug.id, enabled);
      await loadPlugs();
      await refreshRuntime();
    } catch (error) {
      showError(error.message || "Toggle failed");
    } finally {
      powerBtn.disabled = !selectedId;
    }
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    formError.classList.add("hidden");
    const mode = form.querySelector('input[name="plug_form_mode"]:checked').value;
    const payload = {
      host: document.getElementById("plug_form_host").value.trim(),
      title: document.getElementById("plug_form_title").value.trim(),
      description: document.getElementById("plug_form_description").value.trim() || null,
      schedule_type: mode,
      schedule: readScheduleForMode(mode),
    };
    try {
      if (editingId) {
        await updatePlug(editingId, payload);
      } else {
        const created = await createPlug(payload);
        selectedId = String(created.id);
      }
      closeModal();
      await loadPlugs();
      await refreshRuntime();
    } catch (error) {
      formError.textContent = error.message || "Save failed";
      formError.classList.remove("hidden");
    }
  });

  function startPolling() {
    stopPolling();
    loadPlugs();
    runtimePollTimer = setInterval(refreshRuntime, 5000);
    countdownTimer = setInterval(tickCountdown, 1000);
  }

  function stopPolling() {
    if (runtimePollTimer !== null) {
      clearInterval(runtimePollTimer);
      runtimePollTimer = null;
    }
    if (countdownTimer !== null) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
  }

  window.addEventListener("auth:logout", () => {
    stopPolling();
    if (!backdrop.classList.contains("hidden")) {
      closeModal();
    }
    plugs = [];
    lastRuntime = null;
    countdownSeconds = null;
  });

  startPolling();
}
