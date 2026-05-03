// loom-pdf-handler.js — Background script extension
// Adds Page.printToPDF tool support to Loom Chrome.
// Loaded as part of the service worker to handle print_to_pdf tool requests.

(function () {
  "use strict";

  // Listen for messages from the native host bridge
  // This runs in the background service worker context

  // Store the original sendResponse for tool_response messages
  let nativePort = null;

  // Hook into chrome.runtime.connectNative to intercept the port
  const originalConnectNative = chrome.runtime.connectNative;
  chrome.runtime.connectNative = function (...args) {
    const port = originalConnectNative.apply(this, args);
    if (args[0] && (args[0].includes("loom") || args[0].includes("claude"))) {
      nativePort = port;

      // Add our message listener
      port.onMessage.addListener(async (msg) => {
        if (msg.type === "tool_request" && msg.tool === "print_to_pdf") {
          try {
            const result = await handlePrintToPdf(msg.args);
            port.postMessage({
              type: "tool_response",
              id: msg.id,
              result: result
            });
          } catch (error) {
            port.postMessage({
              type: "tool_response",
              id: msg.id,
              error: {
                message: error.message || String(error)
              }
            });
          }
        }
      });
    }
    return port;
  };

  async function handlePrintToPdf(args) {
    const { tabId, options = {} } = args;

    if (!tabId || typeof tabId !== "number") {
      throw new Error("print_to_pdf requires tabId");
    }

    // Attach debugger if not already attached
    const target = { tabId };
    let wasAttached = false;

    try {
      // Try to attach (will fail if already attached, which is fine)
      try {
        await chrome.debugger.attach(target, "1.3");
        wasAttached = true;
      } catch (e) {
        // Already attached or attach failed - check if it's attached
        // If attach failed for another reason, the sendCommand will fail
      }

      // Call Page.printToPDF
      const pdfOptions = {
        printBackground: options.printBackground ?? true,
        displayHeaderFooter: options.displayHeaderFooter ?? false,
        ...options
      };

      return new Promise((resolve, reject) => {
        chrome.debugger.sendCommand(target, "Page.printToPDF", pdfOptions, (result) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
          } else {
            resolve({ content: result.data });
          }
        });
      });
    } finally {
      // Detach if we attached
      if (wasAttached) {
        try {
          await chrome.debugger.detach(target);
        } catch (e) {
          // Ignore detach errors
        }
      }
    }
  }

  console.log("[loom-pdf-handler] Loaded");
})();
