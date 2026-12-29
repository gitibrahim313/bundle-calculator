(function () {
  "use strict";

  const app = window.StockEntryApp;
  const { dom, state, STORAGE_KEYS, PRESETS, utils } = app;

  const ACTIVE_CLASSES = [
    "bg-indigo-600",
    "text-white",
    "border-indigo-600",
    "ring-2",
    "ring-indigo-500/30"
  ];
  const INACTIVE_COMMON_CLASSES = [
    "text-slate-700",
    "border-slate-200",
    "hover:bg-slate-100"
  ];

  let activePresetType = null;
  let draftPresets = [];

  function applyInputSanitizer(input, sanitizeFn) {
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
        } catch (_) {}
      }
    }
    return next;
  }

  function normalizeTextPreset(val, maxLength, uppercase) {
    if (typeof val !== "string" && typeof val !== "number") {
      return null;
    }
    let text = String(val).trim();
    if (uppercase) {
      text = text.toUpperCase();
    }
    text = text.slice(0, maxLength);
    return text || null;
  }

  function normalizePositiveIntPreset(val) {
    if (typeof val === "number") {
      return Number.isInteger(val) && val >= 1 && val <= 99999 ? String(val) : null;
    }
    if (typeof val === "string") {
      const trimmed = val.trim();
      if (!/^\d+$/.test(trimmed)) {
        return null;
      }
      const num = parseInt(trimmed, 10);
      return Number.isFinite(num) && num >= 1 && num <= 99999 ? String(num) : null;
    }
    return null;
  }

  const PRESET_CONFIGS = {
    lot: {
      type: "lot",
      label: "Lot / Line",
      stateKey: "lotPresets",
      storageKey: STORAGE_KEYS.LOT_PRESETS_KEY,
      defaults: PRESETS.LOTS,
      title: "Edit Lot / Line Presets",
      desc: "Customize quick Lot / Line No. buttons (up to 12 characters).",
      placeholder: "e.g. 8 or L-1",
      maxLength: 12,
      inputMode: "text",
      uppercase: false,
      sanitizeInput: (val) => String(val ?? "").slice(0, 12),
      normalizeValue: (val) => normalizeTextPreset(val, 12, false),
      invalidMsg: "Enter a valid Lot / Line (1–12 characters).",
      rowInvalidMsg: "All Lot / Line presets must be 1–12 characters.",
      savedMsg: "Lot / Line presets updated!",
      render: () => renderLotPresets(),
      syncHighlight: () => syncLotHighlight()
    },
    size: {
      type: "size",
      label: "Size",
      stateKey: "sizePresets",
      storageKey: STORAGE_KEYS.SIZE_PRESETS_KEY,
      defaults: PRESETS.SIZES,
      title: "Edit Size Presets",
      desc: "Customize quick Size buttons (auto-uppercased, up to 10 characters).",
      placeholder: "e.g. XXL",
      maxLength: 10,
      inputMode: "text",
      uppercase: true,
      sanitizeInput: (val) => String(val ?? "").toUpperCase().slice(0, 10),
      normalizeValue: (val) => normalizeTextPreset(val, 10, true),
      invalidMsg: "Enter a valid Size (1–10 characters).",
      rowInvalidMsg: "All Size presets must be 1–10 characters.",
      savedMsg: "Size presets updated!",
      render: () => renderSizePresets(),
      syncHighlight: () => syncSizeHighlight()
    },
    qty: {
      type: "qty",
      label: "Quick Qty",
      stateKey: "qtyPresets",
      storageKey: STORAGE_KEYS.QTY_PRESETS_KEY,
      defaults: PRESETS.QTYS,
      title: "Edit Quick Qty",
      desc: "Customize quick quantity buttons (whole numbers 1–99999).",
      placeholder: "e.g. 200",
      maxLength: 5,
      inputMode: "numeric",
      uppercase: false,
      sanitizeInput: (val) => String(val ?? "").replace(/\D/g, "").slice(0, 5),
      normalizeValue: (val) => normalizePositiveIntPreset(val),
      invalidMsg: "Enter a valid quantity (1–99999).",
      rowInvalidMsg: "All Quick Qty presets must be numbers from 1 to 99999.",
      savedMsg: "Quick Qty updated!",
      render: () => renderQtyPresets(),
      syncHighlight: () => syncQtyHighlight()
    }
  };

  function getPresets(type) {
    const cfg = PRESET_CONFIGS[type];
    if (!cfg) return [];
    const list = state[cfg.stateKey];
    return Array.isArray(list) && list.length > 0 ? list : cfg.defaults;
  }

  function renderPresetButtons(container, values, { heightClass, inactiveBgClass, onSelect }) {
    if (!container) return;
    container.textContent = "";

    (Array.isArray(values) ? values : []).forEach((rawValue) => {
      const val = String(rawValue);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.dataset.presetValue = val;
      btn.dataset.inactiveBg = inactiveBgClass;
      btn.className = [
        "w-full min-w-0 overflow-hidden whitespace-nowrap",
        heightClass,
        "px-1 text-[11px] font-semibold rounded border transition active:scale-95",
        "flex items-center justify-center select-none",
        inactiveBgClass,
        ...INACTIVE_COMMON_CLASSES
      ].join(" ");
      btn.textContent = val;
      btn.setAttribute("aria-pressed", "false");
      btn.addEventListener("click", () => onSelect(val));
      container.appendChild(btn);
    });
  }

  function syncPresetHighlight(container, targetValue) {
    if (!container) return;
    const normalizedTarget = String(targetValue || "").trim();
    const buttons = container.querySelectorAll("button[data-preset-value]");

    buttons.forEach((btn) => {
      const inactiveBg = btn.dataset.inactiveBg || "bg-slate-50";
      const isActive = normalizedTarget !== "" && btn.dataset.presetValue === normalizedTarget;

      if (isActive) {
        btn.classList.remove(inactiveBg, ...INACTIVE_COMMON_CLASSES);
        btn.classList.add(...ACTIVE_CLASSES);
      } else {
        btn.classList.remove(...ACTIVE_CLASSES);
        btn.classList.add(inactiveBg, ...INACTIVE_COMMON_CLASSES);
      }
      btn.setAttribute("aria-pressed", isActive ? "true" : "false");
    });
  }

  function syncLotHighlight() {
    syncPresetHighlight(dom.lotPresetsContainer, dom.lotInput ? dom.lotInput.value : "");
  }

  function syncSizeHighlight() {
    const val = dom.sizeInput ? String(dom.sizeInput.value || "").trim().toUpperCase() : "";
    syncPresetHighlight(dom.sizePresetsContainer, val);
  }

  function syncQtyHighlight() {
    syncPresetHighlight(dom.qtyPresetsContainer, dom.qtyInput ? dom.qtyInput.value : "");
  }

  function syncAllHighlights() {
    syncLotHighlight();
    syncSizeHighlight();
    syncQtyHighlight();
  }

  function saveDraft() {
    const draft = {
      lot: dom.lotInput ? dom.lotInput.value : "",
      size: dom.sizeInput ? dom.sizeInput.value : "",
      qty: dom.qtyInput ? dom.qtyInput.value : ""
    };
    utils.safeSetItem(STORAGE_KEYS.DRAFT_KEY, JSON.stringify(draft));
  }

  function loadDraft() {
    const raw = utils.safeGetItem(STORAGE_KEYS.DRAFT_KEY, null);
    if (!raw) {
      syncAllHighlights();
      return;
    }

    try {
      const draft = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (draft && typeof draft === "object") {
        if (dom.lotInput && typeof draft.lot === "string") {
          dom.lotInput.value = draft.lot;
        }
        if (dom.sizeInput && typeof draft.size === "string") {
          dom.sizeInput.value = draft.size.toUpperCase();
        }
        if (dom.qtyInput && (typeof draft.qty === "string" || typeof draft.qty === "number")) {
          dom.qtyInput.value = PRESET_CONFIGS.qty.sanitizeInput(draft.qty);
        }
      }
    } catch (_) {
      // Ignore malformed draft payload
    }

    syncAllHighlights();
  }

  function renderLotPresets() {
    renderPresetButtons(dom.lotPresetsContainer, getPresets("lot"), {
      heightClass: "h-[29px]",
      inactiveBgClass: "bg-slate-50",
      onSelect: (val) => {
        if (dom.lotInput) dom.lotInput.value = val;
        syncLotHighlight();
        saveDraft();
      }
    });
    if (dom.lotPresetsContainer) {
      dom.lotPresetsContainer.querySelectorAll("button").forEach((btn) => {
        btn.style.height = "29px";
      });
    }
    syncLotHighlight();
  }

  function renderSizePresets() {
    renderPresetButtons(dom.sizePresetsContainer, getPresets("size"), {
      heightClass: "h-[29px]",
      inactiveBgClass: "bg-slate-50",
      onSelect: (val) => {
        if (dom.sizeInput) dom.sizeInput.value = val;
        syncSizeHighlight();
        saveDraft();
      }
    });
    if (dom.sizePresetsContainer) {
      dom.sizePresetsContainer.querySelectorAll("button").forEach((btn) => {
        btn.style.height = "29px";
      });
    }
    syncSizeHighlight();
  }

  function renderQtyPresets() {
    renderPresetButtons(dom.qtyPresetsContainer, getPresets("qty"), {
      heightClass: "h-[23px]",
      inactiveBgClass: "bg-white",
      onSelect: (val) => {
        if (dom.qtyInput) dom.qtyInput.value = val;
        syncQtyHighlight();
        saveDraft();
      }
    });
    syncQtyHighlight();
  }

  function configureModalInput(input, cfg) {
    if (!input || !cfg) return;
    input.type = "text";
    input.inputMode = cfg.inputMode;
    input.setAttribute("inputmode", cfg.inputMode);
    input.maxLength = cfg.maxLength;
    input.setAttribute("maxlength", String(cfg.maxLength));
    input.autocomplete = "off";
    if (cfg.inputMode === "numeric") {
      input.setAttribute("pattern", "[0-9]*");
    } else if (typeof input.removeAttribute === "function") {
      input.removeAttribute("pattern");
    }
    if (cfg.uppercase) {
      input.classList.add("uppercase");
    } else {
      input.classList.remove("uppercase");
    }
  }

  function syncDraftFromInputs() {
    const cfg = PRESET_CONFIGS[activePresetType];
    if (!cfg || !dom.presetEditList) return;
    const inputs = dom.presetEditList.querySelectorAll("input[data-preset-index]");
    if (!inputs || inputs.length === 0) return;
    const synced = [];
    inputs.forEach((input) => {
      synced.push(cfg.sanitizeInput(input.value));
    });
    draftPresets = synced;
  }

  function renderPresetEditList() {
    const cfg = PRESET_CONFIGS[activePresetType];
    const list = dom.presetEditList;
    if (!cfg || !list) return;
    list.textContent = "";

    const isOnlyOne = draftPresets.length <= 1;

    draftPresets.forEach((val, idx) => {
      const row = document.createElement("div");
      row.className = "flex items-center gap-1.5";

      const indexLabel = document.createElement("span");
      indexLabel.className = "w-4 text-[10px] font-semibold text-slate-400 text-right shrink-0";
      indexLabel.textContent = (idx + 1) + ".";

      const input = document.createElement("input");
      input.className = "flex-1 min-w-0 h-[30px] px-2.5 text-xs font-bold border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 bg-slate-50 focus:bg-white select-text transition";
      configureModalInput(input, cfg);
      input.value = String(val ?? "");
      input.dataset.presetIndex = String(idx);
      input.setAttribute("aria-label", cfg.label + " preset " + (idx + 1));

      input.addEventListener("input", () => {
        draftPresets[idx] = applyInputSanitizer(input, cfg.sanitizeInput);
      });

      const deleteBtn = document.createElement("button");
      deleteBtn.type = "button";
      deleteBtn.setAttribute("aria-label", "Delete " + cfg.label + " preset " + (val || idx + 1));
      deleteBtn.disabled = isOnlyOne;
      deleteBtn.textContent = "×";
      deleteBtn.className = [
        "w-7 h-[30px] rounded-md border flex items-center justify-center text-sm font-bold leading-none shrink-0 transition",
        isOnlyOne
          ? "border-slate-200 bg-slate-50 text-slate-300 cursor-not-allowed"
          : "border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100 active:scale-95"
      ].join(" ");

      deleteBtn.addEventListener("click", () => {
        syncDraftFromInputs();
        if (draftPresets.length <= 1) {
          utils.showToast("Keep at least 1 " + cfg.label + " preset.", "warning");
          return;
        }
        draftPresets.splice(idx, 1);
        renderPresetEditList();
      });

      row.appendChild(indexLabel);
      row.appendChild(input);
      row.appendChild(deleteBtn);
      list.appendChild(row);
    });
  }

  function openPresetModal(type) {
    const cfg = PRESET_CONFIGS[type];
    if (!cfg || !dom.presetModal) return;

    activePresetType = type;
    draftPresets = getPresets(type).map((val) => String(val));

    if (dom.presetModalTitle) {
      dom.presetModalTitle.textContent = cfg.title;
    }
    if (dom.presetModalDesc) {
      dom.presetModalDesc.textContent = cfg.desc;
    }
    if (dom.newPresetInput) {
      configureModalInput(dom.newPresetInput, cfg);
      dom.newPresetInput.placeholder = cfg.placeholder;
      dom.newPresetInput.value = "";
    }

    renderPresetEditList();

    dom.presetModal.classList.remove("hidden");
    dom.presetModal.classList.add("flex");
  }

  function closePresetModal() {
    activePresetType = null;
    if (!dom.presetModal) return;
    dom.presetModal.classList.add("hidden");
    dom.presetModal.classList.remove("flex");
  }

  function handleAddPreset() {
    const cfg = PRESET_CONFIGS[activePresetType];
    if (!cfg) return;

    syncDraftFromInputs();
    const raw = dom.newPresetInput ? dom.newPresetInput.value : "";
    const normalized = cfg.normalizeValue(raw);
    if (!normalized) {
      utils.showToast(cfg.invalidMsg, "warning");
      if (dom.newPresetInput && typeof dom.newPresetInput.focus === "function") {
        dom.newPresetInput.focus();
      }
      return;
    }

    const exists = draftPresets.some((item) => cfg.normalizeValue(item) === normalized);
    if (exists) {
      utils.showToast(normalized + " is already in the list.", "info");
      if (dom.newPresetInput && typeof dom.newPresetInput.focus === "function") {
        dom.newPresetInput.focus();
      }
      return;
    }

    draftPresets.push(normalized);
    if (dom.newPresetInput) {
      dom.newPresetInput.value = "";
    }
    renderPresetEditList();
  }

  function handleResetPresets() {
    const cfg = PRESET_CONFIGS[activePresetType];
    if (!cfg) return;
    draftPresets = [...cfg.defaults];
    if (dom.newPresetInput) {
      dom.newPresetInput.value = "";
    }
    renderPresetEditList();
    utils.showToast("Defaults loaded. Tap Save to apply.", "info");
  }

  function handleSavePresets() {
    const cfg = PRESET_CONFIGS[activePresetType];
    if (!cfg) return;

    const rowInputs = dom.presetEditList
      ? Array.from(dom.presetEditList.querySelectorAll("input"))
      : [];
    const sourceValues = rowInputs.length > 0
      ? rowInputs.map((input) => input.value)
      : draftPresets;

    if (sourceValues.length === 0) {
      utils.showToast("Keep at least 1 " + cfg.label + " preset.", "warning");
      return;
    }

    const seen = new Set();
    const cleaned = [];

    for (let i = 0; i < sourceValues.length; i += 1) {
      const normalized = cfg.normalizeValue(sourceValues[i]);
      if (!normalized) {
        utils.showToast(cfg.rowInvalidMsg, "warning");
        if (rowInputs[i] && typeof rowInputs[i].focus === "function") {
          rowInputs[i].focus();
        }
        return;
      }
      if (!seen.has(normalized)) {
        seen.add(normalized);
        cleaned.push(normalized);
      }
    }

    if (cleaned.length === 0) {
      utils.showToast("Keep at least 1 " + cfg.label + " preset.", "warning");
      return;
    }

    state[cfg.stateKey] = cleaned;
    utils.safeSetItem(cfg.storageKey, JSON.stringify(cleaned));
    cfg.render();
    cfg.syncHighlight();
    closePresetModal();
    utils.showToast(cfg.savedMsg, "success");
  }

  function bindPresetModalEvents() {
    [
      [dom.editLotPresetsBtn, "lot"],
      [dom.editSizePresetsBtn, "size"],
      [dom.editQuickQtyBtn, "qty"]
    ].forEach(([btn, type]) => {
      if (btn) {
        btn.addEventListener("click", () => openPresetModal(type));
      }
    });

    if (dom.closePresetModalBtn) {
      dom.closePresetModalBtn.addEventListener("click", closePresetModal);
    }
    if (dom.cancelPresetModalBtn) {
      dom.cancelPresetModalBtn.addEventListener("click", closePresetModal);
    }
    if (dom.presetModal) {
      dom.presetModal.addEventListener("click", (e) => {
        if (e.target === dom.presetModal) {
          closePresetModal();
        }
      });
    }
    if (dom.newPresetInput) {
      dom.newPresetInput.addEventListener("input", () => {
        const cfg = PRESET_CONFIGS[activePresetType];
        if (!cfg) return;
        applyInputSanitizer(dom.newPresetInput, cfg.sanitizeInput);
      });
      dom.newPresetInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          handleAddPreset();
        }
      });
    }
    if (dom.addPresetBtn) {
      dom.addPresetBtn.addEventListener("click", handleAddPreset);
    }
    if (dom.resetPresetBtn) {
      dom.resetPresetBtn.addEventListener("click", handleResetPresets);
    }
    if (dom.savePresetBtn) {
      dom.savePresetBtn.addEventListener("click", handleSavePresets);
    }
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      document.addEventListener("keydown", (e) => {
        if (
          e.key === "Escape" &&
          dom.presetModal &&
          !dom.presetModal.classList.contains("hidden")
        ) {
          closePresetModal();
        }
      });
    }
  }

  function bindNumberPad() {
    const scope = dom.entryForm || document;
    const digitButtons = scope.querySelectorAll(".num-btn[data-digit]");

    digitButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!dom.qtyInput) return;
        const digit = String(btn.dataset.digit || "").replace(/\D/g, "");
        if (!digit) return;

        const current = String(dom.qtyInput.value || "").replace(/\D/g, "");
        const next = (current + digit).replace(/^0+(?=\d)/, "").slice(0, 5);
        dom.qtyInput.value = next;

        syncQtyHighlight();
        saveDraft();
      });
    });

    if (dom.clearQtyBtn) {
      dom.clearQtyBtn.addEventListener("click", () => {
        if (dom.qtyInput) dom.qtyInput.value = "";
        syncQtyHighlight();
        saveDraft();
      });
    }

    if (dom.backspaceQtyBtn) {
      dom.backspaceQtyBtn.addEventListener("click", () => {
        if (!dom.qtyInput) return;
        dom.qtyInput.value = String(dom.qtyInput.value || "").slice(0, -1);
        syncQtyHighlight();
        saveDraft();
      });
    }
  }

  function bindInputListeners() {
    if (dom.lotInput) {
      dom.lotInput.addEventListener("input", () => {
        syncLotHighlight();
        saveDraft();
      });
    }

    if (dom.sizeInput) {
      dom.sizeInput.addEventListener("input", () => {
        applyInputSanitizer(dom.sizeInput, (val) => String(val || "").toUpperCase());
        syncSizeHighlight();
        saveDraft();
      });
    }

    if (dom.qtyInput) {
      dom.qtyInput.addEventListener("input", () => {
        applyInputSanitizer(dom.qtyInput, PRESET_CONFIGS.qty.sanitizeInput);
        syncQtyHighlight();
        saveDraft();
      });
    }
  }

  function initPresetsKeypad() {
    renderLotPresets();
    renderSizePresets();
    renderQtyPresets();
    bindInputListeners();
    bindNumberPad();
    bindPresetModalEvents();
    syncAllHighlights();
  }

  app.presetsKeypad = app.presetsKeypad || {};
  Object.assign(app.presetsKeypad, {
    renderLotPresets,
    syncLotHighlight,
    renderSizePresets,
    syncSizeHighlight,
    renderQtyPresets,
    syncQtyHighlight,
    syncAllHighlights,
    saveDraft,
    loadDraft,
    openPresetModal,
    closePresetModal,
    initPresetsKeypad
  });
})();
