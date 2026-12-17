(function () {
  "use strict";

  const app = window.StockEntryApp;
  const { dom, state, STORAGE_KEYS, DEFAULT_COLORS, utils } = app;

  const CSV_HEADERS = ["#", "Date & Time", "Lot", "Size", "Color", "Color Hex", "Qty"];
  const SYNC_DB_NAME = "stock_lot_file_sync_v1";
  const SYNC_STORE_NAME = "handles";
  const SYNC_HANDLE_KEY = "csv_handle";
  const LOT_MAX_LENGTH = 20;

  let editingEntryId = null;
  let editRecordColorOptions = [];
  let handleChangeEpoch = 0;

  function persistEntries() {
    utils.safeSetItem(STORAGE_KEYS.ENTRIES_KEY, JSON.stringify(state.entries));
  }

  function normalizeColorHex(hex) {
    if (typeof utils.normalizeHex === "function") {
      return utils.normalizeHex(hex, "#64748B");
    }
    const raw = String(hex || "").trim();
    return /^#[0-9a-fA-F]{6}$/.test(raw) ? raw.toUpperCase() : "#64748B";
  }

  function createEntryId() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    return `entry_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  function applySanitizedValue(input, sanitizeFn) {
    if (!input) return "";
    const start = input.selectionStart;
    const end = input.selectionEnd;
    const next = sanitizeFn(input.value);
    if (input.value !== next) {
      input.value = next;
      if (
        typeof start === "number" &&
        typeof end === "number" &&
        typeof input.setSelectionRange === "function"
      ) {
        try {
          input.setSelectionRange(Math.min(start, next.length), Math.min(end, next.length));
        } catch (_) { }
      }
    }
    return next;
  }

  function getAndroidBridge() {
    return typeof window !== "undefined" && window.AndroidStockBridge ? window.AndroidStockBridge : null;
  }

  function createAndroidHandle(name, initialText) {
    const bridge = getAndroidBridge();
    return {
      name: name || "stock-lot-records.csv",
      isAndroidBridge: true,
      async queryPermission() { return "granted"; },
      async requestPermission() { return "granted"; },
      async getFile() {
        return { async text() { return initialText || ""; } };
      },
      async createWritable() {
        let buffer = "";
        return {
          async write(data) { buffer = String(data ?? ""); },
          async close() {
            if (!bridge || !bridge.writeLinkedCsv(buffer)) {
              throw new Error("Android write failed");
            }
          }
        };
      }
    };
  }

  function callAndroidPicker(methodName, ...args) {
    const bridge = getAndroidBridge();
    if (!bridge || typeof bridge[methodName] !== "function") {
      return Promise.resolve({ ok: false, error: "unavailable" });
    }
    return new Promise((resolve) => {
      const cbName = "__stockAndroidCb_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6);
      window[cbName] = (result) => {
        try { delete window[cbName]; } catch (_) { window[cbName] = undefined; }
        resolve(result || { ok: false, error: "empty" });
      };
      try {
        bridge[methodName](...args, cbName);
      } catch (err) {
        try { delete window[cbName]; } catch (_) { window[cbName] = undefined; }
        resolve({ ok: false, error: "invoke_failed" });
      }
    });
  }

  function isFileSystemSyncSupported() {
    if (getAndroidBridge()) {
      return true;
    }
    return (
      typeof window !== "undefined" &&
      window.isSecureContext !== false &&
      (typeof window.showSaveFilePicker === "function" ||
        typeof window.showOpenFilePicker === "function")
    );
  }

  function openSyncDatabase() {
    return new Promise((resolve) => {
      try {
        if (typeof indexedDB === "undefined" || typeof indexedDB.open !== "function") {
          resolve(null);
          return;
        }
        const request = indexedDB.open(SYNC_DB_NAME, 1);
        request.onupgradeneeded = () => {
          try {
            const db = request.result;
            if (db && !db.objectStoreNames.contains(SYNC_STORE_NAME)) {
              db.createObjectStore(SYNC_STORE_NAME);
            }
          } catch (_) { }
        };
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => resolve(null);
        request.onblocked = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
  }

  async function saveHandleToIndexedDb(handle) {
    const db = await openSyncDatabase();
    if (!db) return false;

    return new Promise((resolve) => {
      let settled = false;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        try {
          db.close();
        } catch (_) { }
        resolve(ok);
      };

      try {
        const tx = db.transaction(SYNC_STORE_NAME, "readwrite");
        const store = tx.objectStore(SYNC_STORE_NAME);
        if (handle) {
          store.put(handle, SYNC_HANDLE_KEY);
        } else {
          store.delete(SYNC_HANDLE_KEY);
        }
        tx.oncomplete = () => finish(true);
        tx.onerror = () => finish(false);
        tx.onabort = () => finish(false);
      } catch (_) {
        finish(false);
      }
    });
  }

  async function loadHandleFromIndexedDb() {
    const db = await openSyncDatabase();
    if (!db) return null;

    return new Promise((resolve) => {
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        try {
          db.close();
        } catch (_) { }
        resolve(result || null);
      };

      try {
        const tx = db.transaction(SYNC_STORE_NAME, "readonly");
        const store = tx.objectStore(SYNC_STORE_NAME);
        const req = store.get(SYNC_HANDLE_KEY);
        req.onsuccess = () => finish(req.result || null);
        req.onerror = () => finish(null);
        tx.onabort = () => finish(null);
      } catch (_) {
        finish(null);
      }
    });
  }

  function updateSyncDot(isSynced) {
    if (!dom.saveSyncDot) return;
    dom.saveSyncDot.classList.toggle("hidden", !isSynced);
  }

  function updateLinkedFileUI() {
    const hasHandle = Boolean(state.syncedFileHandle);
    updateSyncDot(hasHandle);

    if (dom.linkedFileLabel) {
      if (hasHandle) {
        const fileName = (state.syncedFileHandle && state.syncedFileHandle.name) || "linked.csv";
        dom.linkedFileLabel.textContent = `File: ${fileName}`;
        dom.linkedFileLabel.title = `Linked file: ${fileName} (tap to change or unlink)`;
        dom.linkedFileLabel.classList.remove("hidden");
      } else {
        dom.linkedFileLabel.textContent = "";
        dom.linkedFileLabel.classList.add("hidden");
      }
    }
  }

  function refreshFileSyncModalUI() {
    const supported = isFileSystemSyncSupported();

    if (dom.fileSyncSupportedBox) {
      dom.fileSyncSupportedBox.classList.toggle("hidden", !supported);
    }
    if (dom.fileSyncUnsupportedBox) {
      dom.fileSyncUnsupportedBox.classList.toggle("hidden", supported);
    }
    if (!supported) return;

    const handle = state.syncedFileHandle;
    if (dom.unlinkFileBtn) {
      dom.unlinkFileBtn.classList.toggle("hidden", !handle);
    }
    if (dom.fileSyncStatusText) {
      if (handle) {
        const fileName = handle.name || "CSV file";
        const baseText = `Linked file: ${fileName}. Saving or exporting overwrites this same file.`;
        dom.fileSyncStatusText.textContent = baseText;
        if (typeof handle.queryPermission === "function") {
          handle
            .queryPermission({ mode: "readwrite" })
            .then((perm) => {
              if (
                perm === "prompt" &&
                state.syncedFileHandle === handle &&
                dom.fileSyncStatusText &&
                dom.fileSyncModal &&
                !dom.fileSyncModal.classList.contains("hidden")
              ) {
                dom.fileSyncStatusText.textContent = `${baseText} Tap Save once to grant write access after reload.`;
              }
            })
            .catch(() => { });
        }
      } else {
        dom.fileSyncStatusText.textContent =
          "No CSV file linked yet. Link an existing CSV or create one file once so every Save overwrites that same file.";
      }
    }
  }

  async function setSyncedFileHandle(handle) {
    handleChangeEpoch += 1;
    state.syncedFileHandle = handle || null;
    updateLinkedFileUI();
    if (dom.fileSyncModal && !dom.fileSyncModal.classList.contains("hidden")) {
      refreshFileSyncModalUI();
    }
    if (state.syncedFileHandle && state.syncedFileHandle.isAndroidBridge) {
      await saveHandleToIndexedDb(null);
      return;
    }
    await saveHandleToIndexedDb(state.syncedFileHandle);
  }

  async function restoreSyncedFileHandle() {
    const startEpoch = handleChangeEpoch;
    const bridge = getAndroidBridge();
    if (bridge && typeof bridge.getLinkedFileName === "function") {
      try {
        const linkedName = bridge.getLinkedFileName();
        if (linkedName && startEpoch === handleChangeEpoch && !state.syncedFileHandle) {
          state.syncedFileHandle = createAndroidHandle(linkedName, "");
          updateLinkedFileUI();
          if (dom.fileSyncModal && !dom.fileSyncModal.classList.contains("hidden")) {
            refreshFileSyncModalUI();
          }
          return;
        }
      } catch (_) {}
    }

    const savedHandle = await loadHandleFromIndexedDb();
    if (startEpoch !== handleChangeEpoch || state.syncedFileHandle) {
      return;
    }
    if (savedHandle && typeof savedHandle.createWritable === "function") {
      state.syncedFileHandle = savedHandle;
      updateLinkedFileUI();
      if (dom.fileSyncModal && !dom.fileSyncModal.classList.contains("hidden")) {
        refreshFileSyncModalUI();
      }
    }
  }

  function openFileSyncModal() {
    if (!dom.fileSyncModal) return;
    refreshFileSyncModalUI();
    dom.fileSyncModal.classList.remove("hidden");
  }

  function closeFileSyncModal() {
    if (!dom.fileSyncModal) return;
    dom.fileSyncModal.classList.add("hidden");
  }

  function buildCsvString() {
    const headerRow = CSV_HEADERS.map((cell) => utils.sanitizeCsvCell(cell)).join(",");
    const dataRows = state.entries.map((entry, index) => {
      const displayDate = entry.displayDateTime || utils.formatDateTime(entry.timestamp);
      const cells = [
        index + 1,
        displayDate,
        entry.lot,
        entry.size,
        entry.colorName,
        entry.colorHex,
        entry.qty
      ];
      return cells.map((cell) => utils.sanitizeCsvCell(cell)).join(",");
    });

    return `\uFEFF${[headerRow, ...dataRows].join("\r\n")}`;
  }

  function downloadCsvFile(csvContent) {
    const filename = `stock-lot-records-${utils.getLocalDateKey()}.csv`;
    const bridge = getAndroidBridge();
    if (bridge && typeof bridge.saveSnapshotCsv === "function") {
      callAndroidPicker("saveSnapshotCsv", filename, csvContent);
      return;
    }
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function parseCsvText(rawText) {
    const cleaned = String(rawText || "").replace(/^\uFEFF/, "");
    const rows = [];
    let currentRow = [];
    let currentCell = "";
    let inQuotes = false;

    for (let i = 0; i < cleaned.length; i += 1) {
      const ch = cleaned[i];
      if (inQuotes) {
        if (ch === '"') {
          if (cleaned[i + 1] === '"') {
            currentCell += '"';
            i += 1;
          } else {
            inQuotes = false;
          }
        } else {
          currentCell += ch;
        }
        continue;
      }

      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        currentRow.push(currentCell);
        currentCell = "";
      } else if (ch === "\r" || ch === "\n") {
        if (ch === "\r" && cleaned[i + 1] === "\n") {
          i += 1;
        }
        currentRow.push(currentCell);
        if (currentRow.some((cell) => String(cell).trim() !== "")) {
          rows.push(currentRow);
        }
        currentRow = [];
        currentCell = "";
      } else {
        currentCell += ch;
      }
    }

    currentRow.push(currentCell);
    if (currentRow.some((cell) => String(cell).trim() !== "")) {
      rows.push(currentRow);
    }

    return rows;
  }

  function unneutralizeCsvCell(value) {
    const str = String(value ?? "");
    return /^'(?:[=+\-@\t\r]|[ ]+[=+\-@])/.test(str) ? str.slice(1) : str;
  }

  function parseDisplayDateMetadata(displayDate) {
    const fallbackNow = new Date();
    const match = /^(\d{2})\/(\d{2})\s+(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(displayDate);
    if (match) {
      const day = parseInt(match[1], 10);
      const month = parseInt(match[2], 10);
      let hour = parseInt(match[3], 10);
      const minute = parseInt(match[4], 10);
      const period = match[5].toUpperCase();
      if (period === "PM" && hour < 12) hour += 12;
      if (period === "AM" && hour === 12) hour = 0;

      const candidate = new Date(fallbackNow.getFullYear(), month - 1, day, hour, minute, 0, 0);
      if (
        !Number.isNaN(candidate.getTime()) &&
        candidate.getMonth() === month - 1 &&
        candidate.getDate() === day
      ) {
        return {
          timestamp: candidate.toISOString(),
          dateKey: utils.getLocalDateKey(candidate)
        };
      }
    }

    if (displayDate) {
      const parsed = new Date(displayDate);
      if (!Number.isNaN(parsed.getTime())) {
        return {
          timestamp: parsed.toISOString(),
          dateKey: utils.getLocalDateKey(parsed)
        };
      }
    }

    return {
      timestamp: fallbackNow.toISOString(),
      dateKey: utils.getLocalDateKey(fallbackNow)
    };
  }

  function parseCsvToEntries(rawText) {
    const rows = parseCsvText(rawText);
    if (rows.length === 0) {
      return { hasNonEmptyBeyondHeader: false, entries: [] };
    }

    const firstRowLower = rows[0].map((cell) => unneutralizeCsvCell(cell).trim().toLowerCase());
    const hasHeader =
      firstRowLower.includes("lot") &&
      firstRowLower.includes("size") &&
      (firstRowLower.includes("qty") || firstRowLower.includes("quantity"));

    const dataRows = hasHeader ? rows.slice(1) : rows;
    const hasNonEmptyBeyondHeader = dataRows.length > 0;
    if (!hasNonEmptyBeyondHeader) {
      return { hasNonEmptyBeyondHeader: false, entries: [] };
    }

    const findCol = (candidates, fallbackIdx) => {
      if (!hasHeader) return fallbackIdx;
      for (let i = 0; i < firstRowLower.length; i += 1) {
        if (candidates.includes(firstRowLower[i])) {
          return i;
        }
      }
      return -1;
    };

    const dateIdx = findCol(["date & time", "date", "datetime", "timestamp"], 1);
    const lotIdx = findCol(["lot", "lot / line", "lot / line no."], 2);
    const sizeIdx = findCol(["size"], 3);
    const colorIdx = findCol(["color", "colour"], 4);
    const colorHexIdx = findCol(["color hex", "colour hex", "hex"], 5);
    const qtyIdx = findCol(["qty", "quantity", "pieces"], 6);

    const palette = Array.isArray(state.colors) && state.colors.length > 0 ? state.colors : DEFAULT_COLORS;
    const entries = [];

    for (let i = 0; i < dataRows.length; i += 1) {
      const row = dataRows[i];
      const lot = lotIdx >= 0 ? unneutralizeCsvCell(row[lotIdx]).trim().slice(0, LOT_MAX_LENGTH) : "";
      const size = sizeIdx >= 0 ? unneutralizeCsvCell(row[sizeIdx]).trim().toUpperCase() : "";
      const qtyRaw = qtyIdx >= 0 ? unneutralizeCsvCell(row[qtyIdx]).replace(/,/g, "").trim() : "";
      const qty = /^\d+$/.test(qtyRaw) ? parseInt(qtyRaw, 10) : NaN;

      if (!lot || !size || !Number.isInteger(qty) || qty <= 0) {
        continue;
      }

      const displayDateTime = dateIdx >= 0 ? unneutralizeCsvCell(row[dateIdx]).trim() : "";
      const meta = parseDisplayDateMetadata(displayDateTime);
      const colorNameRaw = colorIdx >= 0 ? unneutralizeCsvCell(row[colorIdx]).trim() : "";
      const colorHexRaw = colorHexIdx >= 0 ? unneutralizeCsvCell(row[colorHexIdx]).trim() : "";
      const matchedPalette = palette.find(
        (c) => c && String(c.name || "").trim().toLowerCase() === colorNameRaw.toLowerCase()
      );
      const hasExplicitHex = /^#?[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?$/.test(colorHexRaw);
      const colorHex = hasExplicitHex
        ? normalizeColorHex(colorHexRaw)
        : normalizeColorHex(matchedPalette ? matchedPalette.hex : "#64748B");

      entries.push({
        id: createEntryId(),
        timestamp: meta.timestamp,
        dateKey: meta.dateKey,
        displayDateTime: displayDateTime || utils.formatDateTime(meta.timestamp),
        lot,
        size,
        colorName: colorNameRaw || (matchedPalette && matchedPalette.name) || colorHex,
        colorHex,
        qty
      });
    }

    return { hasNonEmptyBeyondHeader: true, entries };
  }

  async function ensureReadWritePermission(handle, silent) {
    if (!handle || typeof handle.queryPermission !== "function") {
      return true;
    }

    let perm = await handle.queryPermission({ mode: "readwrite" });
    if (perm === "granted") {
      return true;
    }

    if (silent) {
      utils.showToast(
        perm === "prompt"
          ? "Tap Save once to update linked file"
          : "Linked file permission needed. Tap Save to reconnect.",
        "info"
      );
      return false;
    }

    if (typeof handle.requestPermission === "function") {
      perm = await handle.requestPermission({ mode: "readwrite" });
    }
    if (perm !== "granted") {
      utils.showToast("Write permission needed to update the linked file.", "warning");
      return false;
    }
    return true;
  }

  async function writeCsvToFileHandle(handle, options) {
    const silent = Boolean(options && options.silent);
    if (!handle) return false;

    try {
      const hasPerm = await ensureReadWritePermission(handle, silent);
      if (!hasPerm) return false;

      const writable = await handle.createWritable();
      await writable.write(buildCsvString());
      await writable.close();
      return true;
    } catch (err) {
      if (silent) {
        utils.showToast("Auto-save to linked file failed. Tap Save to reconnect.", "warning");
        return false;
      }
      if (err && err.name === "AbortError") {
        return false;
      }
      if (err && err.name === "NotFoundError") {
        await setSyncedFileHandle(null);
        utils.showToast("Linked file was not found. Please link or create a CSV file.", "warning");
        openFileSyncModal();
        return false;
      }
      if (err && err.name === "NoModificationAllowedError") {
        utils.showToast(
          "Cannot overwrite file while it is open/locked (e.g. in Excel). Close it and tap Save.",
          "warning"
        );
        return false;
      }
      utils.showToast("Could not update linked file. Check permissions or re-link.", "warning");
      return false;
    }
  }

  function renderSummary() {
    const totalCount = state.entries.length;
    const todayKey = utils.getLocalDateKey();
    let todaySum = 0;
    let totalSum = 0;

    for (let i = 0; i < totalCount; i += 1) {
      const entry = state.entries[i];
      const qty = Number(entry.qty) || 0;
      totalSum += qty;
      if (entry.dateKey === todayKey) {
        todaySum += qty;
      }
    }

    if (dom.totalEntries) {
      dom.totalEntries.textContent = totalCount.toLocaleString();
    }
    if (dom.todayQty) {
      dom.todayQty.textContent = todaySum.toLocaleString();
    }
    if (dom.totalQty) {
      dom.totalQty.textContent = totalSum.toLocaleString();
    }
    if (dom.recordsBadge) {
      dom.recordsBadge.textContent = String(totalCount);
      dom.recordsBadge.classList.toggle("hidden", totalCount === 0);
    }
  }

  function getSelectedEditColor() {
    const select = dom.editRecordColorSelect;
    const selectedValue = select ? select.value : "";
    const matched = editRecordColorOptions.find((opt) => opt.value === selectedValue);
    if (matched) {
      return { name: matched.name, hex: matched.hex };
    }
    if (select && select.options && select.selectedIndex >= 0) {
      const selectedOpt = select.options[select.selectedIndex];
      if (selectedOpt) {
        const optHex = normalizeColorHex(
          selectedOpt.dataset && selectedOpt.dataset.colorHex
            ? selectedOpt.dataset.colorHex
            : "#64748B"
        );
        const optName =
          (selectedOpt.dataset && selectedOpt.dataset.colorName) ||
          selectedOpt.textContent ||
          optHex;
        return { name: optName, hex: optHex };
      }
    }
    return { name: "Default", hex: "#64748B" };
  }

  function updateEditColorDot() {
    if (!dom.editRecordColorDot) return;
    const selected = getSelectedEditColor();
    dom.editRecordColorDot.style.backgroundColor = normalizeColorHex(selected.hex);
  }

  function populateEditColorSelect(entry) {
    const select = dom.editRecordColorSelect;
    if (!select) return;

    const palette =
      Array.isArray(state.colors) && state.colors.length > 0 ? state.colors : DEFAULT_COLORS;
    const usedValues = new Set();
    const options = [];

    palette.forEach((color, idx) => {
      if (!color) return;
      const hex = normalizeColorHex(color.hex);
      const name = String(color.name || "").trim() || hex;
      let val = String(color.id || `c_${idx}`);
      while (usedValues.has(val)) {
        val = `${val}_${idx}`;
      }
      usedValues.add(val);
      options.push({ value: val, name, hex, isLegacy: false });
    });

    const entryHex = normalizeColorHex(entry.colorHex);
    const entryName = String(entry.colorName || "").trim() || entryHex;
    const exactMatch = options.find(
      (opt) => opt.name.toLowerCase() === entryName.toLowerCase() && opt.hex === entryHex
    );

    let selectedValue = exactMatch ? exactMatch.value : "";
    if (!exactMatch) {
      const legacyOpt = {
        value: "__entry_current__",
        name: entryName,
        hex: entryHex,
        isLegacy: true
      };
      options.unshift(legacyOpt);
      selectedValue = legacyOpt.value;
    }

    editRecordColorOptions = options;
    select.innerHTML = "";

    options.forEach((opt) => {
      const optionEl = document.createElement("option");
      optionEl.value = opt.value;
      optionEl.textContent = opt.isLegacy ? `${opt.name} (${opt.hex})` : opt.name;
      optionEl.dataset.colorName = opt.name;
      optionEl.dataset.colorHex = opt.hex;
      select.appendChild(optionEl);
    });

    select.value = selectedValue;
    updateEditColorDot();
  }

  function openEditRecordModal(id) {
    if (!dom.editRecordModal) return;
    const entry = state.entries.find((item) => item.id === id);
    if (!entry) return;

    editingEntryId = entry.id;

    if (dom.editRecordLotInput) {
      dom.editRecordLotInput.value = String(entry.lot || "").slice(0, LOT_MAX_LENGTH);
    }
    if (dom.editRecordSizeInput) {
      dom.editRecordSizeInput.value = String(entry.size || "").toUpperCase();
    }
    if (dom.editRecordQtyInput) {
      dom.editRecordQtyInput.value = String(entry.qty || "")
        .replace(/\D/g, "")
        .slice(0, 5);
    }

    populateEditColorSelect(entry);
    dom.editRecordModal.classList.remove("hidden");

    if (dom.editRecordLotInput && typeof dom.editRecordLotInput.focus === "function") {
      dom.editRecordLotInput.focus();
    }
  }

  function closeEditRecordModal() {
    editingEntryId = null;
    editRecordColorOptions = [];
    if (!dom.editRecordModal) return;
    dom.editRecordModal.classList.add("hidden");
  }

  function handleSaveEditedRecord() {
    const lot = (dom.editRecordLotInput ? dom.editRecordLotInput.value : "")
      .trim()
      .slice(0, LOT_MAX_LENGTH);
    if (!lot) {
      utils.showToast("Please enter Lot / Line No.", "error");
      if (dom.editRecordLotInput) dom.editRecordLotInput.focus();
      return false;
    }

    const size = (dom.editRecordSizeInput ? dom.editRecordSizeInput.value : "")
      .trim()
      .toUpperCase();
    if (!size) {
      utils.showToast("Please enter Size.", "error");
      if (dom.editRecordSizeInput) dom.editRecordSizeInput.focus();
      return false;
    }

    const rawQty = (dom.editRecordQtyInput ? dom.editRecordQtyInput.value : "").trim();
    const qty = /^\d+$/.test(rawQty) ? parseInt(rawQty, 10) : NaN;
    if (!Number.isInteger(qty) || qty <= 0) {
      utils.showToast("Please enter a valid quantity (> 0).", "error");
      if (dom.editRecordQtyInput) dom.editRecordQtyInput.focus();
      return false;
    }

    const idx = state.entries.findIndex((item) => item.id === editingEntryId);
    if (idx === -1) {
      closeEditRecordModal();
      return false;
    }

    const selectedColor = getSelectedEditColor();
    const existing = state.entries[idx];

    state.entries[idx] = {
      ...existing,
      id: existing.id,
      timestamp: existing.timestamp,
      dateKey: existing.dateKey,
      displayDateTime: existing.displayDateTime,
      lot,
      size,
      colorName: selectedColor.name || existing.colorName || "Default",
      colorHex: normalizeColorHex(selectedColor.hex),
      qty
    };

    persistEntries();
    renderRecords();
    closeEditRecordModal();

    if (state.syncedFileHandle) {
      writeCsvToFileHandle(state.syncedFileHandle, { silent: true });
    }

    utils.showToast("Record updated!", "success");
    return true;
  }

  function createActionButton({ label, title, className, pathD, onClick }) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `inline-flex items-center justify-center p-1 rounded active:scale-95 transition ${className}`;
    btn.title = title;
    btn.setAttribute("aria-label", label);

    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "w-3.5 h-3.5");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");

    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    path.setAttribute("stroke-width", "2");
    path.setAttribute("d", pathD);

    svg.appendChild(path);
    btn.appendChild(svg);
    btn.addEventListener("click", onClick);
    return btn;
  }

  function createRecordRow(entry, rowNumber) {
    const tr = document.createElement("tr");
    tr.className = "bg-slate-50/75 hover:bg-indigo-50/40 transition";

    const cellClass = "px-1 py-1.5 rounded align-middle";

    // #
    const numTd = document.createElement("td");
    numTd.className = `${cellClass} text-slate-400 font-semibold`;
    numTd.textContent = String(rowNumber);
    tr.appendChild(numTd);

    // Date & Time
    const dateTd = document.createElement("td");
    dateTd.className = `${cellClass} text-[10px] text-slate-600 whitespace-nowrap`;
    dateTd.textContent = entry.displayDateTime || utils.formatDateTime(entry.timestamp);
    tr.appendChild(dateTd);

    // Lot
    const lotTd = document.createElement("td");
    lotTd.className = `${cellClass} font-bold text-slate-800`;
    lotTd.textContent = entry.lot || "";
    tr.appendChild(lotTd);

    // Size
    const sizeTd = document.createElement("td");
    sizeTd.className = cellClass;
    const sizeBadge = document.createElement("span");
    sizeBadge.className =
      "inline-block px-1.5 py-0.5 rounded bg-slate-200/75 text-slate-700 font-bold text-[10px]";
    sizeBadge.textContent = entry.size || "";
    sizeTd.appendChild(sizeBadge);
    tr.appendChild(sizeTd);

    // Color
    const colorTd = document.createElement("td");
    colorTd.className = cellClass;
    const colorWrap = document.createElement("span");
    colorWrap.className = "inline-flex items-center justify-center gap-1 max-w-[88px]";

    const swatch = document.createElement("span");
    swatch.className = "w-2.5 h-2.5 rounded-full border border-slate-300 shrink-0";
    swatch.style.backgroundColor = normalizeColorHex(entry.colorHex);

    const colorLabel = document.createElement("span");
    colorLabel.className = "truncate font-medium text-slate-700";
    colorLabel.textContent = entry.colorName || "";

    colorWrap.appendChild(swatch);
    colorWrap.appendChild(colorLabel);
    colorTd.appendChild(colorWrap);
    tr.appendChild(colorTd);

    // Qty
    const qtyTd = document.createElement("td");
    qtyTd.className = `${cellClass} font-bold text-indigo-600`;
    qtyTd.textContent = (Number(entry.qty) || 0).toLocaleString();
    tr.appendChild(qtyTd);

    // Action
    const actionTd = document.createElement("td");
    actionTd.className = `${cellClass} whitespace-nowrap`;

    const actionWrap = document.createElement("div");
    actionWrap.className = "inline-flex items-center justify-center gap-1";

    const editBtn = createActionButton({
      label: `Edit Lot ${entry.lot || ""} entry`,
      title: "Edit",
      className: "text-indigo-600 hover:bg-indigo-100",
      pathD: "M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z",
      onClick: () => openEditRecordModal(entry.id)
    });

    const delBtn = createActionButton({
      label: `Delete Lot ${entry.lot || ""} entry`,
      title: "Delete",
      className: "text-rose-600 hover:bg-rose-100",
      pathD: "M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16",
      onClick: () => deleteEntry(entry.id)
    });

    actionWrap.appendChild(editBtn);
    actionWrap.appendChild(delBtn);
    actionTd.appendChild(actionWrap);
    tr.appendChild(actionTd);

    return tr;
  }

  function getEl(key) {
    return dom[key] || (typeof document !== "undefined" ? document.getElementById(key) : null);
  }

  function populateFilterSelect(selectEl, defaultLabel, options) {
    if (!selectEl) return;
    const prevValue = selectEl.value || "";
    selectEl.textContent = "";

    const defaultOpt = document.createElement("option");
    defaultOpt.value = "";
    defaultOpt.textContent = defaultLabel;
    selectEl.appendChild(defaultOpt);

    options.forEach(({ value, label }) => {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = label;
      selectEl.appendChild(opt);
    });

    const hasPrev = options.some((item) => item.value === prevValue);
    selectEl.value = hasPrev ? prevValue : "";
  }

  function populateFilterOptions() {
    const lotSet = new Set();
    const sizeSet = new Set();
    const colorSet = new Set();
    const dateSet = new Set();

    state.entries.forEach((entry) => {
      if (entry.lot) lotSet.add(String(entry.lot).trim());
      if (entry.size) sizeSet.add(String(entry.size).trim().toUpperCase());
      if (entry.colorName) colorSet.add(String(entry.colorName).trim());
      if (entry.dateKey) dateSet.add(String(entry.dateKey).trim());
    });

    const sortAlphaNum = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

    populateFilterSelect(
      getEl("filterLotSelect"),
      "All Lots",
      Array.from(lotSet).sort(sortAlphaNum).map((v) => ({ value: v, label: v }))
    );

    populateFilterSelect(
      getEl("filterSizeSelect"),
      "All Sizes",
      Array.from(sizeSet).sort(sortAlphaNum).map((v) => ({ value: v, label: v }))
    );

    populateFilterSelect(
      getEl("filterColorSelect"),
      "All Colors",
      Array.from(colorSet).sort(sortAlphaNum).map((v) => ({ value: v, label: v }))
    );

    const todayKey = utils.getLocalDateKey();
    const dateOptions = Array.from(dateSet)
      .sort((a, b) => b.localeCompare(a))
      .map((dateKey) => ({
        value: dateKey,
        label: dateKey === todayKey ? `Today (${dateKey})` : dateKey
      }));

    populateFilterSelect(getEl("filterDateSelect"), "All Dates", dateOptions);
  }

  function getActiveFilters() {
    const searchInput = getEl("searchInput");
    const lotSelect = getEl("filterLotSelect");
    const sizeSelect = getEl("filterSizeSelect");
    const colorSelect = getEl("filterColorSelect");
    const dateSelect = getEl("filterDateSelect");
    return {
      query: (searchInput ? searchInput.value : "").trim().toLowerCase(),
      lot: lotSelect ? lotSelect.value : "",
      size: sizeSelect ? sizeSelect.value : "",
      color: colorSelect ? colorSelect.value : "",
      date: dateSelect ? dateSelect.value : ""
    };
  }

  function updateFilterIndicators(totalCount, filteredCount) {
    const filters = getActiveFilters();
    const hasDropdownFilter = Boolean(filters.lot || filters.size || filters.color || filters.date);
    const hasAnyFilter = hasDropdownFilter || Boolean(filters.query);

    const clearSearchBtn = getEl("clearSearchBtn");
    if (clearSearchBtn) {
      clearSearchBtn.classList.toggle("hidden", !filters.query);
    }

    const filterActiveDot = getEl("filterActiveDot");
    if (filterActiveDot) {
      filterActiveDot.classList.toggle("hidden", !hasDropdownFilter);
    }

    const filterBtn = getEl("filterBtn");
    const filterPanel = getEl("filterPanel");
    if (filterBtn) {
      const isOpen = filterPanel && !filterPanel.classList.contains("hidden");
      const active = Boolean(isOpen || hasDropdownFilter);
      filterBtn.classList.toggle("border-indigo-400", active);
      filterBtn.classList.toggle("bg-indigo-50", active);
      filterBtn.classList.toggle("hover:bg-indigo-100", active);
      filterBtn.classList.toggle("text-indigo-700", active);
      filterBtn.classList.toggle("border-slate-300", !active);
      filterBtn.classList.toggle("bg-white", !active);
      filterBtn.classList.toggle("hover:bg-slate-100", !active);
      filterBtn.classList.toggle("text-slate-700", !active);
    }

    const filterMatchCount = getEl("filterMatchCount");
    if (filterMatchCount) {
      if (totalCount === 0) {
        filterMatchCount.textContent = "No records saved yet";
      } else if (hasAnyFilter) {
        filterMatchCount.textContent = `Showing ${filteredCount} of ${totalCount} record(s)`;
      } else {
        filterMatchCount.textContent = `Showing all ${totalCount} record(s)`;
      }
    }
  }

  function resetAllFilters() {
    const searchInput = getEl("searchInput");
    const lotSelect = getEl("filterLotSelect");
    const sizeSelect = getEl("filterSizeSelect");
    const colorSelect = getEl("filterColorSelect");
    const dateSelect = getEl("filterDateSelect");
    if (searchInput) searchInput.value = "";
    if (lotSelect) lotSelect.value = "";
    if (sizeSelect) sizeSelect.value = "";
    if (colorSelect) colorSelect.value = "";
    if (dateSelect) dateSelect.value = "";
    renderRecords();
  }

  function toggleFilterPanel() {
    const filterPanel = getEl("filterPanel");
    if (!filterPanel) return;
    const willShow = filterPanel.classList.contains("hidden");
    filterPanel.classList.toggle("hidden", !willShow);
    const filterBtn = getEl("filterBtn");
    if (filterBtn) {
      filterBtn.setAttribute("aria-expanded", willShow ? "true" : "false");
    }
    updateFilterIndicators(state.entries.length, getFilteredEntries().length);
  }

  function handleSearchAction() {
    const searchInput = getEl("searchInput");
    const query = searchInput ? searchInput.value.trim() : "";
    renderRecords();
    if (!query) {
      if (searchInput && typeof searchInput.focus === "function") {
        searchInput.focus();
      }
      utils.showToast("Type Lot, Size, Color, or Date to search.", "info");
      return;
    }
    const matches = getFilteredEntries().length;
    utils.showToast(
      matches > 0
        ? `Found ${matches} matching record(s).`
        : `No records matched "${query}".`,
      matches > 0 ? "success" : "info"
    );
  }

  function getFilteredEntries() {
    const filters = getActiveFilters();
    return state.entries.filter((entry) => {
      if (filters.lot && String(entry.lot || "").trim() !== filters.lot) {
        return false;
      }
      if (filters.size && String(entry.size || "").trim().toUpperCase() !== filters.size) {
        return false;
      }
      if (filters.color && String(entry.colorName || "").trim() !== filters.color) {
        return false;
      }
      if (filters.date && String(entry.dateKey || "").trim() !== filters.date) {
        return false;
      }
      if (filters.query) {
        const displayDate = entry.displayDateTime || utils.formatDateTime(entry.timestamp);
        const haystack = [
          entry.lot,
          entry.size,
          entry.colorName,
          displayDate,
          entry.dateKey || "",
          String(entry.qty)
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(filters.query)) {
          return false;
        }
      }
      return true;
    });
  }

  function renderRecords() {
    renderSummary();
    populateFilterOptions();

    const filtered = getFilteredEntries();
    updateFilterIndicators(state.entries.length, filtered.length);

    if (!dom.entriesBody) return;

    dom.entriesBody.textContent = "";

    if (filtered.length === 0) {
      if (dom.emptyState) {
        dom.emptyState.classList.remove("hidden");
      }
      if (state.entries.length === 0) {
        if (dom.emptyStateTitle) dom.emptyStateTitle.textContent = "No entries yet";
        if (dom.emptyStateDesc) {
          dom.emptyStateDesc.textContent = "Add your first entry from the Entry tab.";
        }
      } else {
        if (dom.emptyStateTitle) dom.emptyStateTitle.textContent = "No matching records";
        if (dom.emptyStateDesc) {
          dom.emptyStateDesc.textContent = "Try clearing or changing your Search or Filter options.";
        }
      }
      return;
    }

    if (dom.emptyState) {
      dom.emptyState.classList.add("hidden");
    }

    const fragment = document.createDocumentFragment();
    for (let i = 0; i < filtered.length; i += 1) {
      fragment.appendChild(createRecordRow(filtered[i], i + 1));
    }
    dom.entriesBody.appendChild(fragment);
  }

  function deleteEntry(id) {
    const target = state.entries.find((item) => item.id === id);
    if (!target) return;

    const message = `Remove Lot ${target.lot} (${target.size}, ${target.colorName}, ${target.qty} pcs)?`;
    utils.openConfirmModal("Delete Entry?", message, () => {
      state.entries = state.entries.filter((item) => item.id !== id);
      persistEntries();
      renderRecords();

      if (state.syncedFileHandle) {
        writeCsvToFileHandle(state.syncedFileHandle, { silent: true });
      }

      utils.showToast("Entry deleted.", "info");
    });
  }

  function saveEntry() {
    const lot = (dom.lotInput ? dom.lotInput.value : "").trim();
    if (!lot) {
      utils.showToast("Please enter Lot / Line No.", "error");
      if (dom.lotInput) dom.lotInput.focus();
      return false;
    }

    const size = (dom.sizeInput ? dom.sizeInput.value : "").trim().toUpperCase();
    if (!size) {
      utils.showToast("Please enter Size.", "error");
      if (dom.sizeInput) dom.sizeInput.focus();
      return false;
    }

    const rawQty = (dom.qtyInput ? dom.qtyInput.value : "").trim();
    const qty = /^\d+$/.test(rawQty) ? parseInt(rawQty, 10) : NaN;
    if (!Number.isInteger(qty) || qty <= 0) {
      utils.showToast("Please enter a valid quantity (> 0).", "error");
      if (dom.qtyInput) dom.qtyInput.focus();
      return false;
    }

    const selectedColor =
      app.colorPicker && typeof app.colorPicker.getSelectedColor === "function"
        ? app.colorPicker.getSelectedColor()
        : { id: "c1", name: "Default", hex: "#1E293B" };

    const now = new Date();
    const entry = {
      id: createEntryId(),
      timestamp: now.toISOString(),
      dateKey: utils.getLocalDateKey(now),
      displayDateTime: utils.formatDateTime(now),
      lot,
      size,
      colorName: selectedColor && selectedColor.name ? selectedColor.name : "Default",
      colorHex: normalizeColorHex(selectedColor && selectedColor.hex),
      qty
    };

    state.entries.unshift(entry);
    persistEntries();

    if (dom.lotInput) dom.lotInput.value = "";
    if (dom.sizeInput) dom.sizeInput.value = "";
    if (dom.qtyInput) dom.qtyInput.value = "";

    if (app.presetsKeypad) {
      if (typeof app.presetsKeypad.syncAllHighlights === "function") {
        app.presetsKeypad.syncAllHighlights();
      }
      if (typeof app.presetsKeypad.saveDraft === "function") {
        app.presetsKeypad.saveDraft();
      }
    }

    renderRecords();

    if (state.syncedFileHandle) {
      writeCsvToFileHandle(state.syncedFileHandle, { silent: true });
    }

    utils.showToast(`Saved: Lot ${lot} · ${size} · ${qty} pcs`, "success");
    return true;
  }

  function entrySignature(entry) {
    return [
      String(entry.displayDateTime || "").trim(),
      String(entry.lot || "").trim(),
      String(entry.size || "").trim().toUpperCase(),
      String(entry.colorName || "").trim().toLowerCase(),
      String(entry.qty ?? "")
    ].join("|");
  }

  async function handleLinkExistingFile() {
    const bridge = getAndroidBridge();
    if (!isFileSystemSyncSupported() || (!bridge && typeof window.showOpenFilePicker !== "function")) {
      refreshFileSyncModalUI();
      utils.showToast("Linking an existing file is not supported in this browser context.", "warning");
      return;
    }

    let handle = null;
    if (bridge) {
      const res = await callAndroidPicker("pickExistingCsv");
      if (!res || !res.ok) {
        if (res && res.error !== "cancelled") {
          utils.showToast("Could not open CSV file.", "warning");
        }
        return;
      }
      handle = createAndroidHandle(res.name, res.content || "");
    } else {
      try {
        const picked = await window.showOpenFilePicker({
          multiple: false,
          types: [
            {
              description: "CSV Spreadsheet",
              accept: { "text/csv": [".csv"] }
            }
          ]
        });
        handle = Array.isArray(picked) ? picked[0] : picked;
      } catch (err) {
        if (err && err.name === "AbortError") {
          return;
        }
        utils.showToast("Could not open file picker.", "warning");
        return;
      }
    }

    if (!handle) return;

    const hasPerm = await ensureReadWritePermission(handle, false);
    if (!hasPerm) return;

    let fileText = "";
    try {
      if (typeof handle.getFile === "function") {
        const file = await handle.getFile();
        fileText = await file.text();
      }
    } catch (_) {
      fileText = "";
    }

    const parsed = parseCsvToEntries(fileText);

    if (state.entries.length > 0) {
      const existingSigs = new Set(state.entries.map(entrySignature));
      const extraFromFile = parsed.entries.filter((item) => !existingSigs.has(entrySignature(item)));

      if (extraFromFile.length > 0) {
        utils.openConfirmModal(
          "Merge Existing CSV?",
          `"${handle.name || "This CSV file"}" already has ${extraFromFile.length} other record(s). Merge them with your current ${state.entries.length} record(s) and save to this same file?`,
          async () => {
            state.entries = [...state.entries, ...extraFromFile];
            persistEntries();
            renderRecords();
            const wrote = await writeCsvToFileHandle(handle, { silent: false });
            if (wrote) {
              await setSyncedFileHandle(handle);
              closeFileSyncModal();
              utils.showToast(
                `Merged & linked ${handle.name || "CSV file"} (${state.entries.length} record(s)).`,
                "success"
              );
            }
          }
        );
        return;
      }

      const wrote = await writeCsvToFileHandle(handle, { silent: false });
      if (wrote) {
        await setSyncedFileHandle(handle);
        closeFileSyncModal();
        utils.showToast(`Linked & saved to ${handle.name || "CSV file"}.`, "success");
      }
      return;
    }

    if (parsed.hasNonEmptyBeyondHeader) {
      if (parsed.entries.length > 0) {
        state.entries = parsed.entries;
        persistEntries();
        renderRecords();
        await setSyncedFileHandle(handle);
        closeFileSyncModal();
        utils.showToast(
          `Linked ${handle.name || "CSV file"} & loaded ${parsed.entries.length} record(s).`,
          "success"
        );
        return;
      }

      utils.openConfirmModal(
        "Overwrite Existing CSV?",
        `"${handle.name || "This CSV file"}" already contains data that could not be imported. Overwrite it with current empty records?`,
        async () => {
          const wrote = await writeCsvToFileHandle(handle, { silent: false });
          if (wrote) {
            await setSyncedFileHandle(handle);
            closeFileSyncModal();
            utils.showToast(`Linked & updated ${handle.name || "CSV file"}.`, "success");
          }
        }
      );
      return;
    }

    const wrote = await writeCsvToFileHandle(handle, { silent: false });
    if (wrote) {
      await setSyncedFileHandle(handle);
      closeFileSyncModal();
      utils.showToast(`Linked ${handle.name || "CSV file"} for same-file sync.`, "success");
    }
  }

  async function handleCreateSyncFile() {
    const bridge = getAndroidBridge();
    if (!isFileSystemSyncSupported() || (!bridge && typeof window.showSaveFilePicker !== "function")) {
      refreshFileSyncModalUI();
      utils.showToast("Creating a synced file is not supported in this browser context.", "warning");
      return;
    }

    const suggestedName = `stock-lot-records-${utils.getLocalDateKey()}.csv`;
    if (bridge) {
      const res = await callAndroidPicker("createCsvFile", suggestedName, buildCsvString());
      if (!res || !res.ok) {
        if (res && res.error !== "cancelled") {
          utils.showToast("Could not create CSV file.", "warning");
        }
        return;
      }
      const androidHandle = createAndroidHandle(res.name || suggestedName, "");
      await setSyncedFileHandle(androidHandle);
      closeFileSyncModal();
      utils.showToast(`Created & linked ${androidHandle.name}.`, "success");
      return;
    }

    let handle = null;
    try {
      handle = await window.showSaveFilePicker({
        suggestedName,
        types: [
          {
            description: "CSV Spreadsheet",
            accept: { "text/csv": [".csv"] }
          }
        ]
      });
    } catch (err) {
      if (err && err.name === "AbortError") {
        return;
      }
      utils.showToast("Could not open save file picker.", "warning");
      return;
    }

    if (!handle) return;

    const wrote = await writeCsvToFileHandle(handle, { silent: false });
    if (wrote) {
      await setSyncedFileHandle(handle);
      closeFileSyncModal();
      utils.showToast(`Created & linked ${handle.name || "CSV file"}.`, "success");
    }
  }

  async function handleUnlinkFile() {
    const bridge = getAndroidBridge();
    if (bridge && typeof bridge.unlinkCsvFile === "function") {
      try { bridge.unlinkCsvFile(); } catch (_) {}
    }
    await setSyncedFileHandle(null);
    utils.showToast("Linked CSV file unlinked.", "info");
  }

  function handleFallbackDownloadCsv() {
    if (state.entries.length === 0) {
      utils.showToast("No records to export yet.", "info");
      return;
    }
    downloadCsvFile(buildCsvString());
    closeFileSyncModal();
    utils.showToast(`Downloaded snapshot CSV (${state.entries.length} record(s)).`, "success");
  }

  async function handleExportCsv() {
    if (state.syncedFileHandle) {
      const wrote = await writeCsvToFileHandle(state.syncedFileHandle, { silent: false });
      if (wrote) {
        utils.showToast(
          `Saved latest records to ${state.syncedFileHandle.name || "linked CSV"}.`,
          "success"
        );
      }
      return;
    }

    if (isFileSystemSyncSupported()) {
      openFileSyncModal();
      return;
    }

    if (state.entries.length === 0) {
      utils.showToast("No records to export yet.", "info");
      return;
    }

    downloadCsvFile(buildCsvString());
    utils.showToast(`Exported ${state.entries.length} record(s) to CSV.`, "success");
  }

  async function handleSaveExcel() {
    if (!state.syncedFileHandle) {
      openFileSyncModal();
      return;
    }

    const wrote = await writeCsvToFileHandle(state.syncedFileHandle, { silent: false });
    if (wrote) {
      utils.showToast(
        `Saved latest records to ${state.syncedFileHandle.name || "linked CSV"}.`,
        "success"
      );
    }
  }

  function handleClearAll() {
    if (state.entries.length === 0) {
      utils.showToast("No records to clear.", "info");
      return;
    }

    utils.openConfirmModal(
      "Clear All Records?",
      "This will permanently delete all saved stock entries.",
      () => {
        state.entries = [];
        persistEntries();
        resetAllFilters();

        if (state.syncedFileHandle) {
          writeCsvToFileHandle(state.syncedFileHandle, { silent: true });
        }

        utils.showToast("All records cleared.", "info");
      }
    );
  }

  function bindEditRecordModalEvents() {
    if (dom.closeEditRecordModalBtn) {
      dom.closeEditRecordModalBtn.addEventListener("click", closeEditRecordModal);
    }
    if (dom.cancelEditRecordModalBtn) {
      dom.cancelEditRecordModalBtn.addEventListener("click", closeEditRecordModal);
    }
    if (dom.saveEditRecordBtn) {
      dom.saveEditRecordBtn.addEventListener("click", handleSaveEditedRecord);
    }
    if (dom.editRecordModal) {
      dom.editRecordModal.addEventListener("click", (event) => {
        if (event.target === dom.editRecordModal) {
          closeEditRecordModal();
        }
      });
    }
    if (dom.editRecordColorSelect) {
      dom.editRecordColorSelect.addEventListener("change", updateEditColorDot);
      dom.editRecordColorSelect.addEventListener("input", updateEditColorDot);
    }
    if (dom.editRecordLotInput) {
      dom.editRecordLotInput.addEventListener("input", () => {
        applySanitizedValue(dom.editRecordLotInput, (val) =>
          String(val || "").slice(0, LOT_MAX_LENGTH)
        );
      });
      dom.editRecordLotInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          handleSaveEditedRecord();
        }
      });
    }
    if (dom.editRecordSizeInput) {
      dom.editRecordSizeInput.addEventListener("input", () => {
        applySanitizedValue(dom.editRecordSizeInput, (val) => String(val || "").toUpperCase());
      });
      dom.editRecordSizeInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          handleSaveEditedRecord();
        }
      });
    }
    if (dom.editRecordQtyInput) {
      dom.editRecordQtyInput.addEventListener("input", () => {
        applySanitizedValue(dom.editRecordQtyInput, (val) =>
          String(val || "").replace(/\D/g, "").slice(0, 5)
        );
      });
      dom.editRecordQtyInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          handleSaveEditedRecord();
        }
      });
    }
  }

  function bindFileSyncModalEvents() {
    if (dom.linkedFileLabel) {
      dom.linkedFileLabel.addEventListener("click", openFileSyncModal);
    }
    if (dom.closeFileSyncModalBtn) {
      dom.closeFileSyncModalBtn.addEventListener("click", closeFileSyncModal);
    }
    if (dom.cancelFileSyncModalBtn) {
      dom.cancelFileSyncModalBtn.addEventListener("click", closeFileSyncModal);
    }
    if (dom.fileSyncModal) {
      dom.fileSyncModal.addEventListener("click", (event) => {
        if (event.target === dom.fileSyncModal) {
          closeFileSyncModal();
        }
      });
    }
    if (dom.linkExistingFileBtn) {
      dom.linkExistingFileBtn.addEventListener("click", handleLinkExistingFile);
    }
    if (dom.createSyncFileBtn) {
      dom.createSyncFileBtn.addEventListener("click", handleCreateSyncFile);
    }
    if (dom.unlinkFileBtn) {
      dom.unlinkFileBtn.addEventListener("click", handleUnlinkFile);
    }
    if (dom.fallbackDownloadCsvBtn) {
      dom.fallbackDownloadCsvBtn.addEventListener("click", handleFallbackDownloadCsv);
    }
  }

  function initRecords() {
    if (dom.entryForm) {
      dom.entryForm.addEventListener("submit", (event) => {
        event.preventDefault();
        saveEntry();
      });
    }
    const searchInput = getEl("searchInput");
    if (searchInput) {
      searchInput.addEventListener("input", renderRecords);
      searchInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          handleSearchAction();
        }
      });
    }
    const clearSearchBtn = getEl("clearSearchBtn");
    if (clearSearchBtn) {
      clearSearchBtn.addEventListener("click", () => {
        if (searchInput) {
          searchInput.value = "";
          if (typeof searchInput.focus === "function") {
            searchInput.focus();
          }
        }
        renderRecords();
      });
    }
    const searchBtn = getEl("searchBtn");
    if (searchBtn) {
      searchBtn.addEventListener("click", handleSearchAction);
    }
    const filterBtn = getEl("filterBtn");
    if (filterBtn) {
      filterBtn.addEventListener("click", toggleFilterPanel);
    }
    [
      getEl("filterLotSelect"),
      getEl("filterSizeSelect"),
      getEl("filterColorSelect"),
      getEl("filterDateSelect")
    ].forEach((selectEl) => {
      if (selectEl) {
        selectEl.addEventListener("change", renderRecords);
      }
    });
    const resetFiltersBtn = getEl("resetFiltersBtn");
    if (resetFiltersBtn) {
      resetFiltersBtn.addEventListener("click", resetAllFilters);
    }
    if (dom.clearAllBtn) {
      dom.clearAllBtn.addEventListener("click", handleClearAll);
    }
    if (dom.exportCsvBtn) {
      dom.exportCsvBtn.addEventListener("click", handleExportCsv);
    }
    if (dom.saveExcelBtn) {
      dom.saveExcelBtn.addEventListener("click", handleSaveExcel);
    }

    bindEditRecordModalEvents();
    bindFileSyncModalEvents();

    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      document.addEventListener(
        "keydown",
        (event) => {
          if (event.key !== "Escape") return;
          if (dom.confirmModal && !dom.confirmModal.classList.contains("hidden")) {
            return;
          }
          if (dom.editRecordModal && !dom.editRecordModal.classList.contains("hidden")) {
            closeEditRecordModal();
            return;
          }
          if (dom.fileSyncModal && !dom.fileSyncModal.classList.contains("hidden")) {
            closeFileSyncModal();
          }
        },
        true
      );
    }

    updateLinkedFileUI();
    restoreSyncedFileHandle();
  }

  app.records = {
    saveEntry,
    deleteEntry,
    renderSummary,
    renderRecords,
    buildCsvString,
    isFileSystemSyncSupported,
    openEditRecordModal,
    closeEditRecordModal,
    openFileSyncModal,
    closeFileSyncModal,
    initRecords
  };
})();
