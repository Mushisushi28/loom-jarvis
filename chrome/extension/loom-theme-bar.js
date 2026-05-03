// loom-theme-bar.js
// Injects the #loom-brand-bar element into sidepanel and options pages.
// Loaded as a content script on chrome-extension:// pages only.
// The bar sits sticky at the top; styled by assets/loom-theme.css.

(function () {
  "use strict";

  const BAR_ID = "loom-brand-bar";
  const ACCENT = "#7C3AED";

  // Only run on our own extension pages
  if (!location.href.startsWith("chrome-extension://")) return;
  if (typeof chrome === "undefined" || !chrome.runtime) return;

  function buildBar() {
    const bar = document.createElement("div");
    bar.id = BAR_ID;

    // Logo placeholder (16x16 icon)
    const logo = document.createElement("img");
    logo.className = "loom-logo";
    logo.src = chrome.runtime.getURL("icon-16.png");
    logo.alt = "Loom";

    // Label
    const label = document.createElement("span");
    label.className = "loom-label";
    label.textContent = "Loom Chrome";

    // Profile pill — populated async from storage
    const pill = document.createElement("span");
    pill.className = "loom-profile-pill";
    pill.textContent = "…";

    // Providers link
    const provLink = document.createElement("button");
    provLink.className = "loom-providers-link";
    provLink.textContent = "Providers";
    provLink.addEventListener("click", () => {
      const url = chrome.runtime.getURL("loom-providers.html");
      window.open(url, "_blank");
    });

    bar.appendChild(logo);
    bar.appendChild(label);
    bar.appendChild(pill);
    bar.appendChild(provLink);

    // Inject theme CSS link if not already present
    if (!document.getElementById("loom-theme-css")) {
      const link = document.createElement("link");
      link.id = "loom-theme-css";
      link.rel = "stylesheet";
      link.href = chrome.runtime.getURL("assets/loom-theme.css");
      document.head.appendChild(link);
    }

    // Populate profile pill from background
    try {
      chrome.runtime.sendMessage({ type: "LOOM_GET_PROFILE_SLUG" }, (resp) => {
        if (chrome.runtime.lastError) return;
        if (resp && resp.profileSlug) {
          const slug = resp.profileSlug;
          pill.textContent = slug.length > 20 ? slug.slice(0, 8) + "…" : slug;
          pill.title = slug;
        }
      });
    } catch (_) {}

    return bar;
  }

  function inject() {
    if (document.getElementById(BAR_ID)) return;

    const target = document.body || document.documentElement;
    if (!target) return;

    const bar = buildBar();
    target.insertBefore(bar, target.firstChild);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", inject);
  } else {
    inject();
  }

  // Re-inject if React blows away the bar
  const observer = new MutationObserver(() => {
    if (!document.getElementById(BAR_ID)) {
      inject();
    }
  });

  const observeTarget = document.body || document.documentElement;
  if (observeTarget) {
    observer.observe(observeTarget, { childList: true, subtree: false });
  } else {
    document.addEventListener("DOMContentLoaded", () => {
      observer.observe(document.body, { childList: true, subtree: false });
    });
  }
})();
