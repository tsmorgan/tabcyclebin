# TabCycleBin

A deliberately simple temporary recycle bin for browser tabs.

TabCycleBin saves every unpinned tab in your focused window with a single keystroke, opens the archive page, and closes the saved tabs. Saved tabs are automatically deleted after **30 days**. Nothing is ever sent to a server.

---

## What it does

- **One keystroke** saves every unpinned tab in the current Chrome window.
- Tabs are stored locally in extension storage as timestamped batches.
- The archive page lets you reopen individual tabs or entire batches.
- Entries expire automatically after 30 days.
- Pinned tabs are never touched.

## Keyboard shortcut

| Platform        | Suggested shortcut            |
| --------------- | ----------------------------- |
| macOS           | **⇧⌘O** (Shift + Command + O) |
| Windows / Linux | **Ctrl+Shift+O**              |

Chrome may already reserve the suggested shortcut for itself or another extension.  
If the shortcut does not work, assign or change it at:

**`chrome://extensions/shortcuts`**

You can always trigger TabCycleBin using the **toolbar button** even if the keyboard shortcut is unavailable.

## How to load the extension (unpacked)

1. Open Chrome and go to `chrome://extensions`
2. Enable **Developer mode** (top-right toggle)
3. Click **Load unpacked**
4. Select the `tab-trash/` folder (the one containing `manifest.json`)
5. The TabCycleBin icon should appear in your toolbar

## How to use

1. Open a window with several unpinned tabs.
2. Press **⇧⌘O** (or **Ctrl+Shift+O** on Windows/Linux), or click the toolbar button.
3. All unpinned tabs in the current window are saved and closed.
4. The TabCycleBin archive page opens automatically.

From the archive you can:

- **Click a title** to reopen that tab in a new browser tab.
- **Restore all** to reopen every tab in a batch.
- **Delete** a single entry, an entire batch, everything before a chosen date, or everything at once.

## Permissions

| Permission | Why it is needed                                                         |
| ---------- | ------------------------------------------------------------------------ |
| `tabs`     | Query tab URLs, titles, and favicons; close saved tabs; open the archive |
| `storage`  | Persist the archive in `chrome.storage.local`                            |
| `alarms`   | Run automatic daily cleanup of expired entries                           |

No host permissions are requested. No content scripts are injected. No data leaves the browser.

## Privacy

All data is stored exclusively in `chrome.storage.local` on your device. TabCycleBin contains no analytics, telemetry, remote requests, accounts, or cloud sync of any kind.

## Inspecting the service worker console

1. Go to `chrome://extensions`
2. Find **TabCycleBin** and click the **Service Worker** link (or **Inspect views: service worker**)
3. The DevTools console for the service worker opens

## Known limitations

- **Restricted pages cannot be restored.** Chrome prevents extensions from reopening pages such as `chrome://`, `chrome-extension://`, the New Tab page, and some other internal URLs. These pages are excluded from capture.
- **File URLs** (`file:///…`) can be saved but may not reopen without the "Allow access to file URLs" option enabled for the extension in `chrome://extensions`.
- **The keyboard shortcut may be taken.** Chrome or another extension may already use ⇧⌘O / Ctrl+Shift+O. Reassign it at `chrome://extensions/shortcuts`.
- **Service worker restarts.** MV3 service workers are not continuously active. Cleanup runs on every restart and via a daily alarm, so expiry may happen slightly after the precise 30-day moment.

---

## Manual test checklist

Run these checks after loading the extension unpacked.

### Capture

- [ ] **Basic capture.** Open several ordinary https tabs. Press ⇧⌘O. All unpinned tabs are saved and closed; the archive opens.
- [ ] **Pinned tabs untouched.** Pin a tab, then capture. The pinned tab remains open and is not in the archive.
- [ ] **Only pinned tabs.** Pin all tabs in a window, then capture. No tabs are saved; the archive opens with an info message.
- [ ] **Single unpinned tab.** Open one tab, capture. It is saved and closed.
- [ ] **Multiple windows.** Open two Chrome windows. Capture from window A. Only window A's tabs are saved; window B is unchanged.
- [ ] **Duplicate trigger.** Press the shortcut twice quickly. Only one batch is created (in-progress lock prevents a second capture).
- [ ] **Toolbar button.** Click the toolbar icon. Same behaviour as the shortcut.

### Archive

- [ ] **Open archived tab.** Click a title in the archive. A new tab opens with the correct URL.
- [ ] **Restore all.** Click "Restore all" on a batch. All tabs in the batch open in the background in their original order.
- [ ] **Delete individual tab.** Click × on a tab entry. It disappears without a confirmation dialog.
- [ ] **Delete batch.** Click "Delete batch". A confirmation dialog appears; confirming removes the batch.
- [ ] **Delete everything.** Click "Delete everything". A confirmation dialog appears; confirming empties the archive.
- [ ] **Date-based delete.** Select a past date and click "Delete". Only tabs saved strictly before that local calendar date are removed.
- [ ] **Empty state.** After deleting all entries the empty-state message is shown.
- [ ] **Live updates.** Open the archive in two tabs. Delete a batch in one; the other updates automatically.

### Expiry

- [ ] **30-day retention.** Entries with `savedAt` older than 30 days are purged on page load (set a breakpoint or manually edit stored data to test).
- [ ] **Entries under 30 days are kept.**

### Error handling

- [ ] **No console errors** in the archive page or service worker during normal use.
- [ ] **No undefined / null crashes** when the archive is empty.

---

## Retention logic reference

```js
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000; // 2592000000 ms

// Entry expires when:
Date.now() >= entry.savedAt + RETENTION_MS;
```

Date-based deletion uses the start of the selected day in the user's local timezone:

```js
// Example: user selects "2026-06-15"
const cutoff = new Date(2026, 5, 15, 0, 0, 0, 0).getTime();
// Entries with savedAt < cutoff are deleted
// Entries with savedAt >= cutoff (i.e. saved on 15 June or later) are kept
```
