(function () {
  "use strict";

  const app = window.StockEntryApp;
  const { dom, state } = app;

  const TOAST_VARIANT_CLASSES = {
    success: "bg-emerald-600 text-white",
    error: "bg-rose-600 text-white",
    warning: "bg-amber-600 text-white",
    info: "bg-slate-900 text-white"
  };

  /**
   * Safely read a string value from localStorage without throwing in restricted contexts.
   * @param {string} key
   * @param {string | null} [fallback=null]
   * @returns {string | null}
   */
  function safeGetItem(key, fallback = null) {
    try {
      const value = window.localStorage.getItem(key);
      return value === null ? fallback : value;
    } catch (_err) {
      return fallback;
    }
  }

  /**
   * Safely write a string value to localStorage without throwing on quota/security errors.
   * @param {string} key
   * @param {string} value
   * @returns {boolean}
   */
  function safeSetItem(key, value) {
    try {
      window.localStorage.setItem(key, String(value));
      return true;
    } catch (_err) {
      return false;
    }
  }

  /**
   * Return the local calendar date key as YYYY-MM-DD.
   * @param {Date | string | number} [dateObj]
   * @returns {string}
   */
  function getLocalDateKey(dateObj = new Date()) {
    const parsed = dateObj instanceof Date ? dateObj : new Date(dateObj);
    const safeDate = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
    const year = safeDate.getFullYear();
    const month = String(safeDate.getMonth() + 1).padStart(2, "0");
    const day = String(safeDate.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  /**
   * Format a date/timestamp into a compact readable string for narrow table cells (e.g. "16/12 10:15 PM").
   * @param {Date | string | number} [dateInput]
   * @returns {string}
   */
  function formatDateTime(dateInput = new Date()) {
    const parsed = dateInput instanceof Date ? dateInput : new Date(dateInput);
    if (Number.isNaN(parsed.getTime())) {
      return "";
    }
    const day = String(parsed.getDate()).padStart(2, "0");
    const month = String(parsed.getMonth() + 1).padStart(2, "0");
    let hours = parsed.getHours();
    const minutes = String(parsed.getMinutes()).padStart(2, "0");
    const period = hours >= 12 ? "PM" : "AM";
    hours = hours % 12;
    if (hours === 0) {
      hours = 12;
    }
    return `${day}/${month} ${hours}:${minutes} ${period}`;
  }

  /**
   * Escape HTML special characters before injecting text into markup.
   * @param {unknown} value
   * @returns {string}
   */
  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  /**
   * Neutralize spreadsheet formula injection and format a cell per RFC-4180.
   * @param {unknown} value
   * @returns {string}
   */
  function sanitizeCsvCell(value) {
    let str = String(value ?? "");
    if (/^[=+\-@\t\r]/.test(str) || /^[ ]+[=+\-@]/.test(str)) {
      str = `'${str}`;
    }
    return `"${str.replace(/"/g, '""')}"`;
  }

  /**
   * Normalize a CSS hex color string (#RGB or #RRGGBB, with or without '#') to uppercase #RRGGBB.
   * @param {unknown} hex
   * @param {string} [fallback="#D4EBF2"]
   * @returns {string}
   */
  function normalizeHex(hex, fallback = "#D4EBF2") {
    if (typeof hex !== "string") {
      return fallback;
    }
    let cleaned = hex.trim();
    if (!cleaned) {
      return fallback;
    }
    if (!cleaned.startsWith("#")) {
      cleaned = `#${cleaned}`;
    }
    const shortMatch = /^#([0-9a-fA-F]{3})$/.exec(cleaned);
    if (shortMatch) {
      const [r, g, b] = shortMatch[1].split("");
      return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
    }
    if (/^#([0-9a-fA-F]{6})$/.test(cleaned)) {
      return cleaned.toUpperCase();
    }
    return fallback;
  }

  /**
   * Convert HSV (h: 0..360, s: 0..100, v: 0..100) to uppercase #RRGGBB hex.
   * @param {number} h
   * @param {number} s
   * @param {number} v
   * @returns {string}
   */
  function hsvToHex(h, s, v) {
    const rawH = Number.isFinite(Number(h)) ? Number(h) : 0;
    const hue = ((rawH % 360) + 360) % 360;
    const sat = Math.max(0, Math.min(100, Number(s) || 0)) / 100;
    const val = Math.max(0, Math.min(100, Number(v) || 0)) / 100;

    const c = val * sat;
    const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
    const m = val - c;

    let r1 = 0;
    let g1 = 0;
    let b1 = 0;

    if (hue < 60) {
      r1 = c;
      g1 = x;
    } else if (hue < 120) {
      r1 = x;
      g1 = c;
    } else if (hue < 180) {
      g1 = c;
      b1 = x;
    } else if (hue < 240) {
      g1 = x;
      b1 = c;
    } else if (hue < 300) {
      r1 = x;
      b1 = c;
    } else {
      r1 = c;
      b1 = x;
    }

    const toHexByte = (channel) =>
      Math.max(0, Math.min(255, Math.round((channel + m) * 255)))
        .toString(16)
        .padStart(2, "0")
        .toUpperCase();

    return `#${toHexByte(r1)}${toHexByte(g1)}${toHexByte(b1)}`;
  }

  /**
   * Convert a hex color string to { h, s, v } (h: 0..360, s: 0..100, v: 0..100).
   * @param {string} hex
   * @returns {{ h: number, s: number, v: number }}
   */
  function hexToHsv(hex) {
    const normalized = normalizeHex(hex, "#D4EBF2");
    const r = parseInt(normalized.slice(1, 3), 16) / 255;
    const g = parseInt(normalized.slice(3, 5), 16) / 255;
    const b = parseInt(normalized.slice(5, 7), 16) / 255;

    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const delta = max - min;

    let h = 0;
    if (delta !== 0) {
      if (max === r) {
        h = 60 * (((g - b) / delta) % 6);
      } else if (max === g) {
        h = 60 * ((b - r) / delta + 2);
      } else {
        h = 60 * ((r - g) / delta + 4);
      }
      if (h < 0) {
        h += 360;
      }
    }

    const s = max === 0 ? 0 : (delta / max) * 100;
    const v = max * 100;

    return {
      h: h + 0,
      s: s + 0,
      v: v + 0
    };
  }

  /**
   * Display a compact floating toast message above the bottom navigation bar.
   * @param {string} message
   * @param {"info" | "success" | "warning" | "error"} [type="info"]
   */
  function showToast(message, type = "info") {
    const container = dom.toastContainer;
    if (!container) {
      return;
    }

    // Keep the mobile viewport tidy if several actions happen rapidly.
    while (container.children && container.children.length >= 3) {
      container.removeChild(container.firstChild);
    }

    const toast = document.createElement("div");
    const variantClass = TOAST_VARIANT_CLASSES[type] || TOAST_VARIANT_CLASSES.info;
    toast.className = `${variantClass} px-3 py-2 rounded-lg shadow-lg text-xs font-semibold text-center max-w-xs mx-auto pointer-events-auto transition-all duration-200 opacity-100`;
    toast.setAttribute("role", "status");
    toast.textContent = String(message ?? "");

    container.appendChild(toast);

    setTimeout(() => {
      toast.classList.remove("opacity-100");
      toast.classList.add("opacity-0", "translate-y-1");
      setTimeout(() => {
        if (toast.parentNode) {
          toast.parentNode.removeChild(toast);
        }
      }, 200);
    }, 2400);
  }

  /**
   * Open the confirmation modal with a title, message, and accept callback.
   * @param {string} title
   * @param {string} message
   * @param {Function} onConfirm
   */
  function openConfirmModal(title, message, onConfirm) {
    if (!dom.confirmModal) {
      return;
    }
    if (dom.confirmTitle) {
      dom.confirmTitle.textContent = title || "Confirm";
    }
    if (dom.confirmMessage) {
      dom.confirmMessage.textContent = message || "Are you sure?";
    }
    state.pendingConfirmCallback = typeof onConfirm === "function" ? onConfirm : null;

    dom.confirmModal.classList.remove("hidden");
    dom.confirmModal.classList.add("flex");
  }

  /**
   * Close the confirmation modal and clear any pending confirm callback.
   */
  function closeConfirmModal() {
    state.pendingConfirmCallback = null;
    if (!dom.confirmModal) {
      return;
    }
    dom.confirmModal.classList.add("hidden");
    dom.confirmModal.classList.remove("flex");
  }

  /**
   * Bind confirm modal button, backdrop, and Escape key listeners.
   */
  function initModalListeners() {
    if (dom.confirmCancelBtn) {
      dom.confirmCancelBtn.addEventListener("click", closeConfirmModal);
    }

    if (dom.confirmOkBtn) {
      dom.confirmOkBtn.addEventListener("click", () => {
        const callback = state.pendingConfirmCallback;
        closeConfirmModal();
        if (typeof callback === "function") {
          callback();
        }
      });
    }

    if (dom.confirmModal) {
      dom.confirmModal.addEventListener("click", (event) => {
        if (event.target === dom.confirmModal) {
          closeConfirmModal();
        }
      });
    }

    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      document.addEventListener("keydown", (event) => {
        if (
          event.key === "Escape" &&
          dom.confirmModal &&
          !dom.confirmModal.classList.contains("hidden")
        ) {
          closeConfirmModal();
        }
      });
    }
  }

  /**
   * Prevent pinch-zoom, Safari gesture-zoom, and Ctrl/Cmd browser zoom on mobile/desktop.
   */
  function initNoZoomGuard() {
    if (typeof document === "undefined" || typeof document.addEventListener !== "function") {
      return;
    }

    const blockEvent = (event) => {
      if (event && event.cancelable !== false) {
        event.preventDefault();
      }
    };

    ["gesturestart", "gesturechange", "gestureend"].forEach((evtName) => {
      document.addEventListener(evtName, blockEvent, { passive: false });
    });

    const blockMultiTouch = (event) => {
      if (event && event.touches && event.touches.length > 1) {
        blockEvent(event);
      }
    };
    document.addEventListener("touchstart", blockMultiTouch, { passive: false });
    document.addEventListener("touchmove", blockMultiTouch, { passive: false });

    document.addEventListener(
      "wheel",
      (event) => {
        if (event && event.ctrlKey) {
          blockEvent(event);
        }
      },
      { passive: false }
    );

    document.addEventListener("keydown", (event) => {
      if (!event || !(event.ctrlKey || event.metaKey)) {
        return;
      }
      if (event.key === "+" || event.key === "-" || event.key === "=" || event.key === "0") {
        blockEvent(event);
      }
    });
  }

  app.utils = {
    safeGetItem,
    safeSetItem,
    getLocalDateKey,
    formatDateTime,
    escapeHtml,
    sanitizeCsvCell,
    normalizeHex,
    hsvToHex,
    hexToHsv,
    showToast,
    openConfirmModal,
    closeConfirmModal,
    initModalListeners,
    initNoZoomGuard
  };
})();
