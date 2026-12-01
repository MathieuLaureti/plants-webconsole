import { getFirmwareDevice, setFirmwareMode, triggerFirmwareCapture } from "./api.js";
import { clearToken, getToken, login } from "./auth.js";
import { startChartPolling, stopChartPolling } from "./charts.js";
import { createGalleryController } from "./gallery.js";
import { initPlugSchedule } from "./plug.js";

let appStarted = false;

function cleanupMediaOnLogout() {
  const mediaEl = document.getElementById("last_image_offset");
  if (!mediaEl) {
    return;
  }
  if (mediaEl.src && mediaEl.src.startsWith("blob:")) {
    URL.revokeObjectURL(mediaEl.src);
  }
  mediaEl.removeAttribute("src");
}

function showLogin(show) {
  const loginEl = document.getElementById("login_panel");
  const appEl = document.getElementById("app_main");
  if (show) {
    loginEl.classList.remove("hidden");
    appEl.classList.add("hidden");
  } else {
    loginEl.classList.add("hidden");
    appEl.classList.remove("hidden");
  }
}

function bindLoginForm() {
  const form = document.getElementById("login_form");
  const errorEl = document.getElementById("login_error");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    errorEl.classList.add("hidden");
    const username = document.getElementById("login_username").value;
    const password = document.getElementById("login_password").value;
    try {
      await login(username, password);
      if (appStarted) {
        window.location.reload();
        return;
      }
      bootApp();
    } catch (error) {
      errorEl.textContent = error.message || "Login failed";
      errorEl.classList.remove("hidden");
    }
  });
}

function bindLogoutButton() {
  const logoutBtn = document.getElementById("logout_btn");
  if (!logoutBtn) {
    return;
  }
  logoutBtn.addEventListener("click", () => {
    clearToken();
    window.dispatchEvent(new Event("auth:logout"));
  });
}

function initFirmwareControls() {
  const modeBtn = document.getElementById("dev_mode_btn");
  const captureBtn = document.getElementById("capture_now_btn");
  if (!modeBtn || !captureBtn) {
    return;
  }

  let currentDevMode = false;

  function renderMode(devMode) {
    currentDevMode = Boolean(devMode);
    modeBtn.textContent = currentDevMode ? "DEV" : "PROD";
    modeBtn.classList.toggle("text-amber-300", currentDevMode);
    modeBtn.classList.toggle("text-slate-200", !currentDevMode);
    captureBtn.classList.toggle("hidden", !currentDevMode);
  }

  getFirmwareDevice()
    .then((data) => renderMode(data?.server_firmware?.dev_mode))
    .catch(() => {
      modeBtn.textContent = "mode: --";
    });

  modeBtn.addEventListener("click", async () => {
    modeBtn.disabled = true;
    try {
      const updated = await setFirmwareMode(!currentDevMode);
      renderMode(updated?.dev_mode);
    } catch (err) {
      modeBtn.title = err.message || "Failed to toggle mode";
    } finally {
      modeBtn.disabled = false;
    }
  });

  captureBtn.addEventListener("click", async () => {
    captureBtn.disabled = true;
    captureBtn.textContent = "Capturing...";
    try {
      await triggerFirmwareCapture();
      const latestBtn = document.getElementById("cam_latest_btn");
      if (latestBtn) {
        latestBtn.click();
      }
    } catch (err) {
      captureBtn.title = err.message || "Capture failed";
    } finally {
      captureBtn.disabled = false;
      captureBtn.textContent = "Take picture";
    }
  });
}

function bootApp() {
  showLogin(false);
  if (appStarted) {
    return;
  }
  appStarted = true;
  startChartPolling();
  createGalleryController().wireControls();
  initPlugSchedule();
  initFirmwareControls();
}

function boot() {
  bindLoginForm();
  bindLogoutButton();
  window.addEventListener("auth:logout", () => {
    stopChartPolling();
    cleanupMediaOnLogout();
    showLogin(true);
  });
  if (getToken()) {
    bootApp();
  } else {
    showLogin(true);
  }
}

boot();
