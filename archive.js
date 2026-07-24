/**
 * archive.js – TabCycleBin archive page logic
 *
 * Renders saved tab batches, handles user actions, and keeps the view in sync
 * with storage via chrome.storage.onChanged events.
 */

import {
  getArchive,
  deleteBatch,
  deleteTab,
  deleteBeforeTimestamp,
  deleteAll,
  RETENTION_MS,
} from "./storage.js";

// ─── Initialisation ───────────────────────────────────────────────────────────

async function init() {
  setupEventHandlers();
  await loadAndRender();
  await checkSessionMessage();

  // Keep UI in sync with any storage changes (from service worker or other tabs).
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.tabCycleBinArchive) {
      loadAndRender();
    }
    if (area === "session" && changes.tabCycleBinMessage?.newValue) {
      displayMessage(changes.tabCycleBinMessage.newValue);
      clearSessionMessage();
    }
  });
}

// ─── Data loading ─────────────────────────────────────────────────────────────

async function loadAndRender() {
  try {
    const archive = await getArchive();
    render(archive);
  } catch (err) {
    showMessage("error", `Failed to load archive: ${err?.message || err}`);
  }
}

// ─── Rendering ────────────────────────────────────────────────────────────────

function render(archive) {
  const batches = archive.batches || [];
  const totalTabs = batches.reduce((sum, b) => sum + (b.tabs?.length ?? 0), 0);

  // Update count
  const countEl = document.getElementById("tabCount");
  if (totalTabs === 0) {
    countEl.textContent = "No tabs saved";
  } else {
    countEl.textContent =
      totalTabs === 1 ? "1 tab saved" : `${totalTabs} tabs saved`;
  }

  const batchList = document.getElementById("batchList");
  const emptyState = document.getElementById("emptyState");

  if (batches.length === 0) {
    batchList.textContent = "";
    emptyState.hidden = false;
    return;
  }

  emptyState.hidden = true;
  batchList.textContent = "";

  for (const batch of batches) {
    batchList.appendChild(renderBatch(batch));
  }
}

function renderBatch(batch) {
  const article = document.createElement("article");
  article.className = "batch";
  article.dataset.batchId = batch.id;

  // ── Batch header ──────────────────────────────────────────────────────────
  const header = document.createElement("div");
  header.className = "batch-header";

  const meta = document.createElement("div");
  meta.className = "batch-meta";

  const timeEl = document.createElement("time");
  timeEl.className = "batch-date";
  const capturedDate = new Date(batch.capturedAt);
  timeEl.dateTime = capturedDate.toISOString();
  timeEl.textContent = formatDateTime(capturedDate);

  const countSpan = document.createElement("span");
  countSpan.className = "batch-count";
  const n = batch.tabs?.length ?? 0;
  countSpan.textContent = n === 1 ? "1 tab" : `${n} tabs`;

  meta.appendChild(timeEl);
  meta.appendChild(countSpan);

  const actionsDiv = document.createElement("div");
  actionsDiv.className = "batch-actions";

  const restoreBtn = document.createElement("button");
  restoreBtn.className = "btn btn-secondary";
  restoreBtn.textContent = "Restore all";
  restoreBtn.addEventListener("click", () => restoreBatch(batch));

  const deleteBatchBtn = document.createElement("button");
  deleteBatchBtn.className = "btn btn-danger-outline";
  deleteBatchBtn.textContent = "Delete batch";
  deleteBatchBtn.addEventListener("click", () => confirmDeleteBatch(batch));

  actionsDiv.appendChild(restoreBtn);
  actionsDiv.appendChild(deleteBatchBtn);

  header.appendChild(meta);
  header.appendChild(actionsDiv);

  // ── Tab list ──────────────────────────────────────────────────────────────
  const ul = document.createElement("ul");
  ul.className = "tab-list";

  const sortedTabs = [...(batch.tabs || [])].sort(
    (a, b) => (a.originalIndex ?? 0) - (b.originalIndex ?? 0),
  );
  for (const tab of sortedTabs) {
    ul.appendChild(renderTabRow(batch.id, tab));
  }

  article.appendChild(header);
  article.appendChild(ul);
  return article;
}

function renderTabRow(batchId, tab) {
  const li = document.createElement("li");
  li.className = "tab-entry";
  li.dataset.tabId = tab.id;

  // Favicon
  const faviconWrap = document.createElement("span");
  faviconWrap.className = "favicon-wrap";
  faviconWrap.setAttribute("aria-hidden", "true");
  if (tab.favIconUrl) {
    const img = document.createElement("img");
    img.className = "favicon";
    img.width = 16;
    img.height = 16;
    img.alt = "";
    img.src = tab.favIconUrl;
    img.addEventListener("error", () => {
      faviconWrap.classList.add("favicon-fallback");
      img.remove();
    });
    faviconWrap.appendChild(img);
  } else {
    faviconWrap.classList.add("favicon-fallback");
  }

  // Title link
  const titleLink = document.createElement("a");
  titleLink.className = "tab-title";
  titleLink.href = tab.url;
  titleLink.target = "_blank";
  titleLink.rel = "noopener noreferrer";
  // Use DOM text (never innerHTML) to prevent XSS from stored data.
  titleLink.textContent = tab.title || tab.url;
  titleLink.title = tab.url; // full URL as tooltip

  // Host
  const hostSpan = document.createElement("span");
  hostSpan.className = "tab-host";
  hostSpan.setAttribute("aria-hidden", "true");
  try {
    const u = new URL(tab.url);
    hostSpan.textContent = u.hostname;
    hostSpan.title = tab.url;
  } catch {
    hostSpan.textContent = "";
  }

  // Expiry date
  const expirySpan = document.createElement("span");
  expirySpan.className = "tab-expiry";
  const expiryDate = new Date(tab.savedAt + RETENTION_MS);
  expirySpan.textContent = "Expires " + formatDate(expiryDate);

  // Delete button (no confirmation required for individual tabs)
  const delBtn = document.createElement("button");
  delBtn.className = "btn-icon";
  delBtn.setAttribute("aria-label", `Delete "${tab.title || tab.url}"`);
  delBtn.textContent = "×";
  delBtn.addEventListener("click", () => handleDeleteTab(batchId, tab));

  li.appendChild(faviconWrap);
  li.appendChild(titleLink);
  li.appendChild(hostSpan);
  li.appendChild(expirySpan);
  li.appendChild(delBtn);
  return li;
}

// ─── Date / time formatting ───────────────────────────────────────────────────

function formatDateTime(date) {
  return date.toLocaleString(undefined, {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDate(date) {
  return date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

// ─── Actions ──────────────────────────────────────────────────────────────────

async function restoreBatch(batch) {
  const sorted = [...(batch.tabs || [])].sort(
    (a, b) => (a.originalIndex ?? 0) - (b.originalIndex ?? 0),
  );
  // Open all tabs in the background (no focus switches). Preserve order by
  // awaiting each create so Chrome assigns them in the correct sequence.
  for (const tab of sorted) {
    try {
      await chrome.tabs.create({ url: tab.url, active: false });
    } catch (e) {
      console.warn("[TabCycleBin] Could not restore tab:", tab.url, e);
    }
  }
}

async function confirmDeleteBatch(batch) {
  const n = batch.tabs?.length ?? 0;
  const label = n === 1 ? "1 tab" : `${n} tabs`;
  showConfirm(
    `Delete this batch of ${label}? This cannot be undone.`,
    async () => {
      try {
        await deleteBatch(batch.id);
      } catch (e) {
        showMessage("error", `Failed to delete batch: ${e?.message || e}`);
      }
    },
  );
}

async function handleDeleteTab(batchId, tab) {
  // Individual tab deletion requires no confirmation.
  try {
    await deleteTab(batchId, tab.id);
  } catch (e) {
    showMessage("error", `Failed to delete tab: ${e?.message || e}`);
  }
}

// ─── Event handler setup ──────────────────────────────────────────────────────

function setupEventHandlers() {
  const deleteBeforeInput = document.getElementById("deleteBefore");
  const deleteBeforeBtn = document.getElementById("deleteBeforeBtn");

  deleteBeforeInput.addEventListener("input", () => {
    deleteBeforeBtn.disabled = !deleteBeforeInput.value;
  });

  deleteBeforeBtn.addEventListener("click", () => {
    const value = deleteBeforeInput.value;
    if (!value) return;

    // Parse as start-of-day in local timezone (strictly before this date).
    const [year, month, day] = value.split("-").map(Number);
    const cutoff = new Date(year, month - 1, day, 0, 0, 0, 0).getTime();

    const humanDate = new Date(year, month - 1, day).toLocaleDateString(
      undefined,
      {
        weekday: "long",
        year: "numeric",
        month: "long",
        day: "numeric",
      },
    );

    showConfirm(
      `Delete all tabs saved before ${humanDate}? Tabs saved on ${humanDate} will be kept. This cannot be undone.`,
      async () => {
        try {
          await deleteBeforeTimestamp(cutoff);
        } catch (e) {
          showMessage("error", `Failed to delete: ${e?.message || e}`);
        }
      },
    );
  });

  document.getElementById("deleteAllBtn").addEventListener("click", () => {
    showConfirm("Delete all saved tabs? This cannot be undone.", async () => {
      try {
        await deleteAll();
      } catch (e) {
        showMessage("error", `Failed to delete: ${e?.message || e}`);
      }
    });
  });
}

// ─── Confirmation dialog ──────────────────────────────────────────────────────

function showConfirm(message, onConfirm) {
  const dialog = document.getElementById("confirmDialog");
  // Use DOM text, not innerHTML.
  document.getElementById("confirmMessage").textContent = message;

  const okBtn = document.getElementById("confirmOk");
  const cancelBtn = document.getElementById("confirmCancel");

  function cleanup() {
    okBtn.removeEventListener("click", handleOk);
    cancelBtn.removeEventListener("click", handleCancel);
    dialog.removeEventListener("close", handleClose);
    dialog.close();
  }

  function handleOk() {
    cleanup();
    onConfirm();
  }
  function handleCancel() {
    cleanup();
  }
  function handleClose() {
    cleanup();
  } // handles Escape key

  okBtn.addEventListener("click", handleOk);
  cancelBtn.addEventListener("click", handleCancel);
  dialog.addEventListener("close", handleClose, { once: true });

  dialog.showModal();
}

// ─── Message banner ───────────────────────────────────────────────────────────

let _messageTimer = null;

function showMessage(type, text) {
  const banner = document.getElementById("messageBanner");
  banner.textContent = text; // safe – uses textContent not innerHTML
  banner.className = `message-banner message-${type}`;
  banner.hidden = false;

  clearTimeout(_messageTimer);
  if (type !== "error") {
    _messageTimer = setTimeout(() => {
      banner.hidden = true;
    }, 6000);
  }
}

function displayMessage({ type, text }) {
  showMessage(type, text);
}

// ─── Session message (from service worker) ───────────────────────────────────

async function checkSessionMessage() {
  try {
    const result = await chrome.storage.session.get("tabCycleBinMessage");
    if (result.tabCycleBinMessage) {
      displayMessage(result.tabCycleBinMessage);
      clearSessionMessage();
    }
  } catch {
    // chrome.storage.session unavailable in some environments – ignore.
  }
}

async function clearSessionMessage() {
  try {
    await chrome.storage.session.remove("tabCycleBinMessage");
  } catch {
    // ignore
  }
}

// ─── Start ────────────────────────────────────────────────────────────────────

document.addEventListener("DOMContentLoaded", init);
