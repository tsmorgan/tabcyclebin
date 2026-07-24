/**
 * service-worker.js – TabCycleBin Manifest V3 service worker
 *
 * Handles the trash-tabs command and toolbar-button click.
 * Saves unpinned tabs to local storage, then closes them.
 */

import { addBatch, runCleanup } from "./storage.js";

// ─── In-progress lock ─────────────────────────────────────────────────────────

let captureInProgress = false;

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getArchiveUrl() {
  return chrome.runtime.getURL("archive.html");
}

/**
 * Returns true for URLs that Chrome can reliably reopen.
 */
function isRestorableUrl(url) {
  try {
    const { protocol } = new URL(url);
    return (
      protocol === "http:" || protocol === "https:" || protocol === "file:"
    );
  } catch {
    return false;
  }
}

/**
 * Find the existing archive tab and focus it, or open a new one.
 * @param {number} windowId – the window to open a new tab in if none exists
 * @returns {Promise<chrome.tabs.Tab>}
 */
async function openOrFocusArchive(windowId) {
  const archiveUrl = getArchiveUrl();
  const existing = await chrome.tabs.query({ url: archiveUrl });
  if (existing.length > 0) {
    const tab = existing[0];
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
    return tab;
  }
  return chrome.tabs.create({ url: archiveUrl, windowId });
}

/**
 * Store a short-lived message (error or info) for the archive page to display.
 * Uses chrome.storage.session so the message does not persist across browser
 * restarts and does not consume chrome.storage.local quota.
 */
async function setSessionMessage(type, text) {
  try {
    await chrome.storage.session.set({ tabCycleBinMessage: { type, text } });
  } catch {
    // session storage unavailable in very old builds – ignore
  }
}

// ─── Core capture flow ────────────────────────────────────────────────────────

async function captureTabs(windowId) {
  if (captureInProgress) {
    console.log(
      "[TabCycleBin] Capture already in progress – ignoring duplicate trigger.",
    );
    return;
  }
  captureInProgress = true;

  try {
    const extensionBase = chrome.runtime.getURL("");

    // 1. Query all unpinned tabs in this window.
    const allTabs = await chrome.tabs.query({ windowId, pinned: false });

    // 2. Filter to eligible tabs only.
    const eligibleTabs = allTabs.filter((tab) => {
      const url = tab.url || tab.pendingUrl || "";
      if (!url) return false;
      if (url.startsWith(extensionBase)) return false; // exclude our own pages
      if (!isRestorableUrl(url)) return false;
      return true;
    });

    if (eligibleTabs.length === 0) {
      console.log("[TabCycleBin] No eligible tabs to capture.");
      await setSessionMessage(
        "info",
        "No unpinned tabs to save in this window.",
      );
      await openOrFocusArchive(windowId);
      return;
    }

    // 3. Remember IDs NOW, before any async work that could affect them.
    const capturedTabIds = eligibleTabs.map((t) => t.id);

    // 4. Build the batch entirely in memory.
    const now = Date.now();
    const batch = {
      id: crypto.randomUUID(),
      capturedAt: now,
      sourceWindowId: windowId,
      tabs: eligibleTabs.map((tab) => ({
        id: crypto.randomUUID(),
        title: tab.title || "",
        url: tab.url || tab.pendingUrl || "",
        favIconUrl: tab.favIconUrl || "",
        savedAt: now,
        originalIndex: tab.index,
      })),
    };

    // 5. Persist the batch. If this throws, we never close anything.
    try {
      await addBatch(batch);
    } catch (storageError) {
      const msg = storageError?.message || String(storageError);
      const isQuota =
        msg.toLowerCase().includes("quota") ||
        msg.toLowerCase().includes("storage");
      const userMessage = isQuota
        ? "Could not save tabs – extension storage is full. Please delete some archived tabs and try again."
        : `Could not save tabs: ${msg}`;
      console.error("[TabCycleBin] Storage write failed:", storageError);
      await setSessionMessage("error", userMessage);
      await openOrFocusArchive(windowId);
      return; // do NOT close tabs
    }

    // 6. Open or focus the archive page.
    let archiveTabId = null;
    try {
      const archiveTab = await openOrFocusArchive(windowId);
      archiveTabId = archiveTab?.id ?? null;
    } catch (e) {
      console.error("[TabCycleBin] Could not open archive page:", e);
    }

    // 7. Close captured tabs (never the archive tab itself).
    for (const id of capturedTabIds) {
      if (id === archiveTabId) continue;
      try {
        await chrome.tabs.remove(id);
      } catch {
        // Tab was already closed externally – not an error.
        console.log(`[TabCycleBin] Tab ${id} was already gone.`);
      }
    }

    console.log(`[TabCycleBin] Saved and closed ${batch.tabs.length} tab(s).`);
  } catch (err) {
    console.error("[TabCycleBin] Unexpected capture error:", err);
    // Tabs have not been closed (error occurred before step 7).
    try {
      await setSessionMessage(
        "error",
        `Capture failed unexpectedly: ${err?.message || err}`,
      );
      await openOrFocusArchive(windowId);
    } catch {
      // Best-effort.
    }
  } finally {
    captureInProgress = false;
  }
}

// ─── Event listeners ──────────────────────────────────────────────────────────

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "trash-tabs") return;
  try {
    const win = await chrome.windows.getLastFocused({
      windowTypes: ["normal"],
    });
    if (win?.id != null) {
      await captureTabs(win.id);
    }
  } catch (e) {
    console.error("[TabCycleBin] Command handler error:", e);
  }
});

chrome.action.onClicked.addListener(async (_tab) => {
  try {
    const win = await chrome.windows.getLastFocused({
      windowTypes: ["normal"],
    });
    if (win?.id != null) {
      await captureTabs(win.id);
    }
  } catch (e) {
    console.error("[TabCycleBin] Action click error:", e);
  }
});

// ─── Alarms ───────────────────────────────────────────────────────────────────

chrome.runtime.onInstalled.addListener(() => {
  // Create the daily cleanup alarm on first install / update.
  chrome.alarms.create("daily-cleanup", {
    delayInMinutes: 60, // first run one hour after install
    periodInMinutes: 24 * 60, // then once every 24 hours
  });
  runCleanup().catch((e) =>
    console.error("[TabCycleBin] onInstalled cleanup failed:", e),
  );
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "daily-cleanup") {
    runCleanup().catch((e) =>
      console.error("[TabCycleBin] Alarm cleanup failed:", e),
    );
  }
});

// ─── Startup cleanup ──────────────────────────────────────────────────────────
// MV3 service workers restart regularly. Run cleanup each time so expired
// entries are removed even if the alarm never fired.
runCleanup().catch((e) =>
  console.error("[TabCycleBin] Startup cleanup failed:", e),
);
