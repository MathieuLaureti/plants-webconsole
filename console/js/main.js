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

function bootApp() {
  showLogin(false);
  if (appStarted) {
    return;
  }
  appStarted = true;
  startChartPolling();
  createGalleryController().wireControls();
  initPlugSchedule();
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
