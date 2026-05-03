// loom-options-inject.js — Content script
// Waits for options.html React render to settle, then injects a "Custom Providers" nav entry.
// Only runs on chrome-extension:// pages matching options.html.
// Safe to run on all URLs — bails immediately if not on the extension options page.

(function () {
  "use strict";

  if (!location.href.includes("options.html")) return;
  if (typeof chrome === "undefined" || !chrome.runtime) return;

  const LOOM_BTN_ID = "loom-custom-providers-btn";
  const ACCENT = "#7C3AED";

  function injectButton() {
    if (document.getElementById(LOOM_BTN_ID)) return; // already injected

    // Look for the nav/sidebar rendered by React. Claude options typically renders a <nav> or <ul> with settings tabs.
    const possibleNavs = [
      document.querySelector("nav"),
      document.querySelector('[role="navigation"]'),
      document.querySelector('[class*="sidebar"]'),
      document.querySelector('[class*="nav"]'),
      document.querySelector('[class*="menu"]'),
    ].filter(Boolean);

    const nav = possibleNavs[0];
    if (!nav) return;

    const btn = document.createElement("button");
    btn.id = LOOM_BTN_ID;
    btn.textContent = "Custom Providers";
    Object.assign(btn.style, {
      display: "flex",
      alignItems: "center",
      gap: "8px",
      width: "100%",
      padding: "8px 16px",
      background: "transparent",
      border: "none",
      borderLeft: "3px solid " + ACCENT,
      color: ACCENT,
      fontSize: "14px",
      fontWeight: "600",
      cursor: "pointer",
      textAlign: "left",
      marginTop: "4px",
    });

    btn.addEventListener("mouseenter", () => { btn.style.background = "#EDE9FE"; });
    btn.addEventListener("mouseleave", () => { btn.style.background = "transparent"; });
    btn.addEventListener("click", () => {
      const url = chrome.runtime.getURL("loom-providers.html");
      window.open(url, "_blank");
    });

    nav.appendChild(btn);
  }

  // Poll/observe for React rendering the nav
  let attempts = 0;
  const MAX_ATTEMPTS = 30;

  function tryInject() {
    injectButton();
    attempts++;
    if (!document.getElementById(LOOM_BTN_ID) && attempts < MAX_ATTEMPTS) {
      setTimeout(tryInject, 300);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", tryInject);
  } else {
    tryInject();
  }

  // Also observe DOM mutations (React re-renders)
  const observer = new MutationObserver(() => {
    if (!document.getElementById(LOOM_BTN_ID)) {
      injectButton();
    }
  });

  observer.observe(document.body || document.documentElement, {
    childList: true,
    subtree: true,
  });
})();
