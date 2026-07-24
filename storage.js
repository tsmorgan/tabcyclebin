/**
 * storage.js – Archive data storage module for TabCycleBin
 *
 * All reads and writes go through this module. Mutations are serialised through
 * a promise queue to prevent lost updates from overlapping read-modify-write
 * operations.
 */

export const RETENTION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days in milliseconds
const SCHEMA_VERSION = 1;
const STORAGE_KEY = "tabCycleBinArchive";

// ─── Default structure ────────────────────────────────────────────────────────

function defaultArchive() {
  return {
    schemaVersion: SCHEMA_VERSION,
    settings: { retentionDays: 30 },
    batches: [],
  };
}

// ─── Promise queue (serialises all mutations) ─────────────────────────────────

let _queue = Promise.resolve();

/**
 * Enqueue a mutation function. Each mutation runs after the previous one
 * completes, whether it resolved or rejected.
 */
function enqueue(fn) {
  // Chain on the previous tail; always advance the queue even if fn throws.
  const p = _queue.then(fn, fn);
  _queue = p.catch(() => {});
  return p;
}

// ─── Raw read / write ─────────────────────────────────────────────────────────

async function _read() {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  const raw = result[STORAGE_KEY];
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.batches)) {
    return defaultArchive();
  }
  return {
    schemaVersion: raw.schemaVersion || SCHEMA_VERSION,
    settings: Object.assign({ retentionDays: 30 }, raw.settings || {}),
    batches: raw.batches,
  };
}

async function _write(archive) {
  await chrome.storage.local.set({ [STORAGE_KEY]: archive });
}

// ─── Expiry logic ─────────────────────────────────────────────────────────────

/**
 * Return a copy of archive with expired entries and empty batches removed.
 * Pure function – does not touch storage.
 */
export function purgeExpiredFromArchive(archive) {
  const cutoff = Date.now() - RETENTION_MS;
  const batches = archive.batches
    .map((batch) => ({
      ...batch,
      tabs: (batch.tabs || []).filter(
        (tab) => typeof tab.savedAt === "number" && tab.savedAt > cutoff,
      ),
    }))
    .filter((batch) => batch.tabs.length > 0);
  return { ...archive, batches };
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Read and return the current archive after purging expired entries.
 * Does not write back to storage; use runCleanup() for that.
 */
export async function getArchive() {
  const archive = await _read();
  return purgeExpiredFromArchive(archive);
}

/**
 * Add a new batch to the front of the archive (newest-first).
 * Purges expired entries before writing.
 */
export async function addBatch(batch) {
  return enqueue(async () => {
    let archive = await _read();
    archive = purgeExpiredFromArchive(archive);
    archive.batches.unshift(batch);
    await _write(archive);
  });
}

/**
 * Delete a batch by ID.
 */
export async function deleteBatch(batchId) {
  return enqueue(async () => {
    const archive = await _read();
    archive.batches = archive.batches.filter((b) => b.id !== batchId);
    await _write(archive);
  });
}

/**
 * Delete a single tab entry. Removes the parent batch if it becomes empty.
 */
export async function deleteTab(batchId, tabId) {
  return enqueue(async () => {
    const archive = await _read();
    const batch = archive.batches.find((b) => b.id === batchId);
    if (batch) {
      batch.tabs = batch.tabs.filter((t) => t.id !== tabId);
    }
    archive.batches = archive.batches.filter(
      (b) => b.tabs && b.tabs.length > 0,
    );
    await _write(archive);
  });
}

/**
 * Delete all entries saved strictly before cutoffMs (Unix epoch milliseconds).
 * Removes batches that become empty.
 */
export async function deleteBeforeTimestamp(cutoffMs) {
  return enqueue(async () => {
    const archive = await _read();
    archive.batches = archive.batches
      .map((batch) => ({
        ...batch,
        tabs: (batch.tabs || []).filter((tab) => tab.savedAt >= cutoffMs),
      }))
      .filter((batch) => batch.tabs.length > 0);
    await _write(archive);
  });
}

/**
 * Delete all saved tabs and batches.
 */
export async function deleteAll() {
  return enqueue(async () => {
    await _write(defaultArchive());
  });
}

/**
 * Purge expired entries and persist the result if anything changed.
 * Safe to call frequently (no-op if nothing expired).
 */
export async function runCleanup() {
  return enqueue(async () => {
    const archive = await _read();
    const cleaned = purgeExpiredFromArchive(archive);
    const originalCount = archive.batches.reduce(
      (s, b) => s + b.tabs.length,
      0,
    );
    const cleanedCount = cleaned.batches.reduce((s, b) => s + b.tabs.length, 0);
    if (
      cleanedCount !== originalCount ||
      cleaned.batches.length !== archive.batches.length
    ) {
      await _write(cleaned);
    }
  });
}
