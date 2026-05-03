// Loom Chrome - Options page logic
// Manages provider selection, connection state display, and storage prefs.

const STORAGE_KEY = "loom_provider";
const PERSIST_KEY = "loom_persist_session";

const PROVIDER_URLS = {
  "claude.ai": "https://claude.ai",
  "chatgpt.com": "https://chatgpt.com",
};

// ---- Helpers ----
function $(sel) { return document.querySelector(sel); }
function toast() {
  const t = $("#toast");
  t.classList.add("show");
  setTimeout(() => t.classList.remove("show"), 1500);
}

// ---- Load state ----
async function loadState() {
  const data = await chrome.storage.local.get([STORAGE_KEY, PERSIST_KEY]);
  const provider = data[STORAGE_KEY] || "none";
  const persist = data[PERSIST_KEY] || false;

  $("#provider-select").value = provider;
  $("#persist-toggle").checked = persist;
  updateProviderUI(provider);
}

function updateProviderUI(provider) {
  const stateSection = $("#provider-state-section");
  const statusText = $("#provider-status-text");
  const connectBtn = $("#connect-btn");

  if (provider === "none") {
    stateSection.classList.add("hidden");
    return;
  }

  stateSection.classList.remove("hidden");

  // Check if we have evidence of a session by trying to read a flag.
  // Since we don't intercept cookies, we just report based on whether
  // the user has visited the provider. We use a simple timestamp-based check.
  chrome.storage.local.get("loom_last_login", (data) => {
    const lastLogin = data.loom_last_login || 0;
    // Consider "connected" if user logged in within the last 24h
    const connected = (Date.now() - lastLogin) < 86400000;
    if (connected) {
      statusText.textContent = "Connected (session active)";
      statusText.className = "value connected";
    } else {
      statusText.textContent = "Not Connected";
      statusText.className = "value disconnected";
    }
  });

  connectBtn.textContent = `Open ${provider}`;
  connectBtn.onclick = () => openProviderLogin(provider);
}

// ---- Save provider ----
$("#provider-select").addEventListener("change", async (e) => {
  const provider = e.target.value;
  await chrome.storage.local.set({ [STORAGE_KEY]: provider });

  // Notify background to update sidepanel behavior
  chrome.runtime.sendMessage({ type: "provider_changed", provider });
  updateProviderUI(provider);
  toast();
});

// ---- Persist toggle ----
$("#persist-toggle").addEventListener("change", async (e) => {
  await chrome.storage.local.set({ [PERSIST_KEY]: e.target.checked });
  toast();
});

// ---- Open login ----
function openProviderLogin(provider) {
  const url = PROVIDER_URLS[provider];
  if (!url) return;

  chrome.tabs.create({ url, active: true });

  // Record that user opened login page
  chrome.storage.local.set({ loom_last_login: Date.now() });

  // Update status immediately
  const statusText = $("#provider-status-text");
  statusText.textContent = "Awaiting sign-in...";
  statusText.className = "value connected";

  // After 5s, refresh status
  setTimeout(() => updateProviderUI(provider), 5000);
}

// ---- Extension info ----
function loadInfo() {
  const id = chrome.runtime.id;
  $("#ext-id").textContent = id.slice(0, 16) + "...";

  chrome.identity.getProfileUserInfo({ accountStatus: "ANY" }, (info) => {
    $("#profile-info").textContent = info.email || "(none)";
  });

  // Check native host via background ping
  chrome.runtime.sendMessage({ type: "ping_options" }, (resp) => {
    const el = $("#native-status");
    if (resp && resp.ok) {
      el.textContent = "Connected";
      el.className = "value connected";
    } else {
      el.textContent = "Disconnected";
      el.className = "value disconnected";
    }
  });
}

// ---- Init ----
loadState();
loadInfo();
