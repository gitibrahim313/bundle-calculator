(function () {
  "use strict";

  const app = window.StockEntryApp;
  const { STORAGE_KEYS, PRESETS, DEFAULT_COLORS, dom, state, utils } = app;

  const ACTIVE_NAV_CLASSES = [
    "text-indigo-600",
    "border-indigo-600",
    "bg-indigo-50/40",
    "font-semibold"
  ];

  const INACTIVE_NAV_CLASSES = [
    "text-slate-500",
    "border-transparent",
    "hover:text-slate-800",
    "font-medium"
  ];

  /**
   * Return a fresh copy of the default garment color swatches.
   * @returns {Array<{ id: string, name: string, hex: string }>}
   */
  function cloneDefaultColors() {
    return DEFAULT_COLORS.map((color) => ({ ...color }));
  }

  /**
   * Apply active or inactive Tailwind state classes to a bottom navigation button.
   * @param {HTMLElement | null} btn
   * @param {boolean} isActive
   */
  function setNavButtonState(btn, isActive) {
    if (!btn) {
      return;
    }
    if (isActive) {
      btn.classList.remove(...INACTIVE_NAV_CLASSES);
      btn.classList.add(...ACTIVE_NAV_CLASSES);
      btn.setAttribute("aria-current", "page");
    } else {
      btn.classList.remove(...ACTIVE_NAV_CLASSES);
      btn.classList.add(...INACTIVE_NAV_CLASSES);
      btn.removeAttribute("aria-current");
    }
  }

  /**
   * Switch between the "entry" and "records" tabs, stopping live camera and refreshing records as needed.
   * @param {"entry" | "records"} tab
   */
  function switchTab(tab) {
    const nextTab = tab === "records" ? "records" : "entry";
    const isEntry = nextTab === "entry";
    state.activeTab = nextTab;

    if (dom.tabEntry) {
      if (isEntry) {
        dom.tabEntry.classList.remove("hidden");
      } else {
        dom.tabEntry.classList.add("hidden");
      }
    }

    if (dom.tabRecords) {
      if (isEntry) {
        dom.tabRecords.classList.add("hidden");
      } else {
        dom.tabRecords.classList.remove("hidden");
      }
    }

    setNavButtonState(dom.navEntryBtn, isEntry);
    setNavButtonState(dom.navRecordsBtn, !isEntry);

    if (!isEntry) {
      if (app.cameraOcr && typeof app.cameraOcr.stopLiveCamera === "function") {
        app.cameraOcr.stopLiveCamera();
      }
      if (app.records && typeof app.records.renderRecords === "function") {
        app.records.renderRecords();
      }
    }

    utils.safeSetItem(STORAGE_KEYS.TAB_KEY, nextTab);
  }

  /**
   * Restore persisted stock entries safely, discarding malformed records.
   */
  function restoreEntries() {
    const raw = utils.safeGetItem(STORAGE_KEYS.ENTRIES_KEY, "[]");
    let parsed = [];
    try {
      parsed = JSON.parse(raw);
    } catch (_err) {
      parsed = [];
    }

    if (!Array.isArray(parsed)) {
      state.entries = [];
      return;
    }

    state.entries = parsed.reduce((acc, item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        return acc;
      }

      const lot = String(item.lot ?? "").trim();
      const size = String(item.size ?? "").trim().toUpperCase();
      const qty = Number(item.qty);

      if (!lot || !size || !Number.isFinite(qty) || qty <= 0) {
        return acc;
      }

      const timestamp = item.timestamp || new Date().toISOString();
      const dateKey =
        typeof item.dateKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(item.dateKey)
          ? item.dateKey
          : utils.getLocalDateKey(timestamp);
      const displayDateTime =
        typeof item.displayDateTime === "string" && item.displayDateTime.trim()
          ? item.displayDateTime.trim()
          : utils.formatDateTime(timestamp);
      const colorHex = utils.normalizeHex(item.colorHex, "#D4EBF2");
      const colorName = String(item.colorName ?? "").trim() || colorHex;

      acc.push({
        ...item,
        id: item.id != null ? String(item.id) : `${Date.now()}-${acc.length}`,
        timestamp,
        dateKey,
        displayDateTime,
        lot,
        size,
        colorName,
        colorHex,
        qty: Math.floor(qty)
      });

      return acc;
    }, []);
  }

  /**
   * Restore persisted color swatches (falling back to DEFAULT_COLORS) and selected color ID.
   */
  function restoreColors() {
    const raw = utils.safeGetItem(STORAGE_KEYS.COLORS_KEY, "");
    let parsed = null;
    if (raw) {
      try {
        parsed = JSON.parse(raw);
      } catch (_err) {
        parsed = null;
      }
    }

    const validColors = Array.isArray(parsed)
      ? parsed.reduce((acc, item) => {
          if (!item || typeof item !== "object" || Array.isArray(item)) {
            return acc;
          }
          const id = String(item.id ?? "").trim();
          if (!id) {
            return acc;
          }
          const hex = utils.normalizeHex(item.hex, "#D4EBF2");
          const name = String(item.name ?? "").trim() || hex;
          acc.push({ id, name, hex });
          return acc;
        }, [])
      : [];

    state.colors = validColors.length > 0 ? validColors : cloneDefaultColors();

    const savedColorId = utils.safeGetItem(STORAGE_KEYS.SELECTED_COLOR_KEY, "");
    const hasSaved = state.colors.some((color) => color.id === savedColorId);
    state.selectedColorId = hasSaved ? savedColorId : state.colors[0].id;
  }

  /**
   * Restore a persisted preset list safely, normalizing, deduplicating, and falling back to defaults.
   * @param {string} storageKey
   * @param {string[]} defaultList
   * @param {(value: unknown) => string | null} normalizeFn
   * @returns {string[]}
   */
  function restorePresetList(storageKey, defaultList, normalizeFn) {
    const raw = utils.safeGetItem(storageKey, "");
    let parsed = null;
    if (raw) {
      try {
        parsed = JSON.parse(raw);
      } catch (_err) {
        parsed = null;
      }
    }

    const seen = new Set();
    const validPresets = Array.isArray(parsed)
      ? parsed.reduce((acc, item) => {
          const normalized = normalizeFn(item);
          if (normalized && !seen.has(normalized)) {
            seen.add(normalized);
            acc.push(normalized);
          }
          return acc;
        }, [])
      : [];

    return validPresets.length > 0 ? validPresets : [...defaultList];
  }

  function normalizeLotPreset(item) {
    if (typeof item !== "string" && typeof item !== "number") {
      return null;
    }
    const trimmed = String(item).trim().slice(0, 12);
    return trimmed || null;
  }

  function normalizeSizePreset(item) {
    if (typeof item !== "string" && typeof item !== "number") {
      return null;
    }
    const trimmed = String(item).trim().toUpperCase().slice(0, 10);
    return trimmed || null;
  }

  function normalizeQtyPreset(item) {
    if (typeof item === "number") {
      return Number.isInteger(item) && item >= 1 && item <= 99999 ? String(item) : null;
    }
    if (typeof item === "string") {
      const trimmed = item.trim();
      if (!/^\d+$/.test(trimmed)) {
        return null;
      }
      const num = parseInt(trimmed, 10);
      return Number.isFinite(num) && num >= 1 && num <= 99999 ? String(num) : null;
    }
    return null;
  }

  let deferredInstallPrompt = null;

  function initPwaSupport() {
    if (typeof window === "undefined") {
      return;
    }

    const isHttp =
      window.location &&
      (window.location.protocol === "http:" || window.location.protocol === "https:");

    if (
      isHttp &&
      typeof navigator !== "undefined" &&
      "serviceWorker" in navigator &&
      typeof navigator.serviceWorker.register === "function"
    ) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }

    if (typeof window.addEventListener === "function") {
      window.addEventListener("beforeinstallprompt", (event) => {
        event.preventDefault();
        deferredInstallPrompt = event;
        if (dom.installBanner) {
          dom.installBanner.classList.remove("hidden");
        }
      });

      window.addEventListener("appinstalled", () => {
        deferredInstallPrompt = null;
        if (dom.installBanner) {
          dom.installBanner.classList.add("hidden");
        }
        utils.showToast("App installed!", "success");
      });
    }

    if (dom.installAppBtn) {
      dom.installAppBtn.addEventListener("click", async () => {
        if (!deferredInstallPrompt) return;
        try {
          deferredInstallPrompt.prompt();
          await deferredInstallPrompt.userChoice;
        } catch (_) {}
        deferredInstallPrompt = null;
        if (dom.installBanner) {
          dom.installBanner.classList.add("hidden");
        }
      });
    }
  }

  /**
   * Initialize application state, modules, navigation listeners, and persisted UI state.
   */
  function initApp() {
    restoreEntries();
    restoreColors();
    state.lotPresets = restorePresetList(STORAGE_KEYS.LOT_PRESETS_KEY, PRESETS.LOTS, normalizeLotPreset);
    state.sizePresets = restorePresetList(STORAGE_KEYS.SIZE_PRESETS_KEY, PRESETS.SIZES, normalizeSizePreset);
    state.qtyPresets = restorePresetList(STORAGE_KEYS.QTY_PRESETS_KEY, PRESETS.QTYS, normalizeQtyPreset);

    if (typeof utils.initNoZoomGuard === "function") {
      utils.initNoZoomGuard();
    }
    if (typeof utils.initModalListeners === "function") {
      utils.initModalListeners();
    }
    initPwaSupport();
    if (app.presetsKeypad && typeof app.presetsKeypad.initPresetsKeypad === "function") {
      app.presetsKeypad.initPresetsKeypad();
    }
    if (app.colorPicker && typeof app.colorPicker.initColorPicker === "function") {
      app.colorPicker.initColorPicker();
    }
    if (app.cameraOcr && typeof app.cameraOcr.initCameraOcr === "function") {
      app.cameraOcr.initCameraOcr();
    }
    if (app.records && typeof app.records.initRecords === "function") {
      app.records.initRecords();
    }

    if (dom.navEntryBtn) {
      dom.navEntryBtn.addEventListener("click", () => switchTab("entry"));
    }
    if (dom.navRecordsBtn) {
      dom.navRecordsBtn.addEventListener("click", () => switchTab("records"));
    }

    if (app.presetsKeypad && typeof app.presetsKeypad.loadDraft === "function") {
      app.presetsKeypad.loadDraft();
    }
    if (app.records && typeof app.records.renderRecords === "function") {
      app.records.renderRecords();
    }

    const savedTab = utils.safeGetItem(STORAGE_KEYS.TAB_KEY, "entry");
    switchTab(savedTab === "records" ? "records" : "entry");
  }

  app.navigation.switchTab = switchTab;

  if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener("DOMContentLoaded", initApp);
  }
})();
