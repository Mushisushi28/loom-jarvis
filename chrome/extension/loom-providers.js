// loom-providers.js — Custom Providers panel for Loom Chrome extension
// Vanilla JS, no React dependency. Persists to chrome.storage.sync.
// Storage key: "loomCustomProviders" -> { active: string|null, providers: Provider[] }
// Provider: { id, name, baseUrl, apiKey, modelAlias, createdAt }

(function () {
  "use strict";

  const STORAGE_KEY = "loomCustomProviders";

  function genId() {
    return "prov_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function showStatus(msg, type) {
    const el = document.getElementById("status-msg");
    el.textContent = msg;
    el.className = type; // 'success' or 'error'
    setTimeout(() => { el.className = ""; el.textContent = ""; }, 4000);
  }

  function loadState() {
    return new Promise((resolve) => {
      if (typeof chrome !== "undefined" && chrome.storage) {
        chrome.storage.sync.get(STORAGE_KEY, (res) => {
          resolve(res[STORAGE_KEY] || { active: null, providers: [] });
        });
      } else {
        // Fallback for plain browser testing without extension context
        const raw = localStorage.getItem(STORAGE_KEY);
        resolve(raw ? JSON.parse(raw) : { active: null, providers: [] });
      }
    });
  }

  function saveState(state) {
    return new Promise((resolve) => {
      if (typeof chrome !== "undefined" && chrome.storage) {
        chrome.storage.sync.set({ [STORAGE_KEY]: state }, resolve);
      } else {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
        resolve();
      }
    });
  }

  function renderProviders(state) {
    const list = document.getElementById("providers-list");
    list.innerHTML = "";

    if (!state.providers.length) {
      list.innerHTML = `
        <div class="empty-state">
          <svg width="40" height="40" fill="none" viewBox="0 0 24 24" stroke="#9CA3AF" stroke-width="1.5">
            <path stroke-linecap="round" stroke-linejoin="round"
              d="M5.25 14.25h13.5m-13.5 0a3 3 0 01-3-3m3 3a3 3 0 003 3h7.5a3 3 0 003-3m-13.5 0V9a3 3 0 013-3h7.5a3 3 0 013 3v5.25"/>
          </svg>
          No custom providers yet. Add one above to route extension calls through Z.ai, OpenAI, or any OpenAI-compatible endpoint.
        </div>`;
      return;
    }

    state.providers.forEach((p) => {
      const isActive = state.active === p.id;
      const card = document.createElement("div");
      card.className = "card";
      card.innerHTML = `
        <div class="card-header">
          <span class="card-name">${escHtml(p.name)}</span>
          ${isActive ? '<span class="active-badge">Active</span>' : ""}
        </div>
        <div class="card-meta">Base URL: ${escHtml(p.baseUrl)}</div>
        <div class="card-meta">Model alias: ${escHtml(p.modelAlias || "(not set)")}</div>
        <div class="card-meta">API key: ${"*".repeat(12)}</div>
        <div class="card-actions">
          ${!isActive ? `<button class="btn btn-primary" data-set-active="${p.id}">Set Active</button>` : `<button class="btn btn-secondary" data-deactivate="${p.id}">Deactivate</button>`}
          <button class="btn btn-danger" data-delete="${p.id}">Delete</button>
        </div>`;
      list.appendChild(card);
    });

    // Wire buttons
    list.querySelectorAll("[data-set-active]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const s = await loadState();
        s.active = btn.dataset.setActive;
        await saveState(s);
        showStatus("Active provider updated.", "success");
        renderProviders(s);
        notifyBackground(s);
      });
    });

    list.querySelectorAll("[data-deactivate]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const s = await loadState();
        s.active = null;
        await saveState(s);
        showStatus("Provider deactivated. Using Anthropic default.", "success");
        renderProviders(s);
        notifyBackground(s);
      });
    });

    list.querySelectorAll("[data-delete]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!confirm("Delete this provider?")) return;
        const s = await loadState();
        const id = btn.dataset.delete;
        s.providers = s.providers.filter((p) => p.id !== id);
        if (s.active === id) s.active = null;
        await saveState(s);
        showStatus("Provider deleted.", "success");
        renderProviders(s);
        notifyBackground(s);
      });
    });
  }

  function escHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // Notify background service worker so it can apply routing immediately
  function notifyBackground(state) {
    if (typeof chrome !== "undefined" && chrome.runtime) {
      chrome.runtime.sendMessage({ type: "LOOM_PROVIDERS_UPDATED", state }).catch(() => {});
    }
  }

  async function init() {
    const state = await loadState();
    renderProviders(state);

    const toggleBtn = document.getElementById("toggle-form-btn");
    const addForm = document.getElementById("add-form");
    const saveBtn = document.getElementById("save-btn");
    const cancelBtn = document.getElementById("cancel-btn");

    toggleBtn.addEventListener("click", () => {
      const open = addForm.style.display !== "none";
      addForm.style.display = open ? "none" : "block";
      addForm.classList.toggle("active", !open);
      toggleBtn.textContent = open ? "+ New Provider" : "Collapse";
    });

    cancelBtn.addEventListener("click", () => {
      addForm.style.display = "none";
      addForm.classList.remove("active");
      toggleBtn.textContent = "+ New Provider";
      clearForm();
    });

    saveBtn.addEventListener("click", async () => {
      const name = document.getElementById("f-name").value.trim();
      const baseUrl = document.getElementById("f-url").value.trim();
      const modelAlias = document.getElementById("f-model").value.trim();
      const apiKey = document.getElementById("f-key").value.trim();
      const setActive = document.getElementById("f-active").checked;

      if (!name || !baseUrl || !apiKey) {
        showStatus("Name, Base URL and API key are required.", "error");
        return;
      }

      const s = await loadState();
      const newProv = {
        id: genId(),
        name,
        baseUrl,
        modelAlias,
        apiKey,
        createdAt: new Date().toISOString(),
      };
      s.providers.push(newProv);
      if (setActive) s.active = newProv.id;
      await saveState(s);
      showStatus("Provider saved.", "success");
      renderProviders(s);
      notifyBackground(s);
      addForm.style.display = "none";
      addForm.classList.remove("active");
      toggleBtn.textContent = "+ New Provider";
      clearForm();
    });
  }

  function clearForm() {
    ["f-name", "f-url", "f-model", "f-key"].forEach((id) => {
      document.getElementById(id).value = "";
    });
    document.getElementById("f-active").checked = false;
  }

  document.addEventListener("DOMContentLoaded", init);
})();
