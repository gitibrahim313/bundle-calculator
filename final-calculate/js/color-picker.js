(function () {
  "use strict";

  const app = window.StockEntryApp;
  const { dom, state, STORAGE_KEYS, DEFAULT_COLORS, utils } = app;

  let hsvState = { h: 210, s: 60, v: 90 };
  let editingColorId = null;

  function getPalette() {
    if (Array.isArray(state.colors) && state.colors.length > 0) {
      return state.colors;
    }
    return DEFAULT_COLORS;
  }

  function getSelectedColor() {
    const palette = getPalette();
    const matched = palette.find((c) => c && c.id === state.selectedColorId);
    const chosen = matched || palette[0] || DEFAULT_COLORS[0];
    return {
      id: chosen.id,
      name: chosen.name,
      hex: utils.normalizeHex(chosen.hex, "#64748B")
    };
  }

  function persistColors() {
    utils.safeSetItem(STORAGE_KEYS.COLORS_KEY, JSON.stringify(state.colors));
    utils.safeSetItem(STORAGE_KEYS.SELECTED_COLOR_KEY, state.selectedColorId || "");
  }

  function createCheckIcon() {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "w-3 h-3 text-indigo-600 shrink-0");
    svg.setAttribute("fill", "none");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "3");

    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    path.setAttribute("d", "M5 13l4 4L19 7");
    svg.appendChild(path);
    return svg;
  }

  function renderColorCards() {
    const grid = dom.colorCardsGrid;
    if (!grid) return;
    grid.textContent = "";

    const palette = getPalette();
    const selected = getSelectedColor();
    state.selectedColorId = selected.id;

    palette.forEach((color) => {
      if (!color) return;
      const safeHex = utils.normalizeHex(color.hex, "#64748B");
      const isSelected = color.id === selected.id;

      const card = document.createElement("button");
      card.type = "button";
      card.dataset.colorId = color.id;
      card.setAttribute("aria-pressed", isSelected ? "true" : "false");
      card.title = color.name || safeHex;
      card.className = [
        "rounded-lg px-1.5 py-2 border text-left flex items-center gap-1.5 transition active:scale-95 min-w-0",
        isSelected
          ? "border-indigo-600 bg-indigo-50/70 ring-2 ring-indigo-500/30 text-indigo-950"
          : "border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
      ].join(" ");
      card.style.minHeight = "38px";

      const dot = document.createElement("span");
      dot.className = "w-3.5 h-3.5 rounded-full shrink-0 border border-slate-300/80";
      dot.style.backgroundColor = safeHex;

      const label = document.createElement("span");
      label.className = "text-[10px] font-semibold truncate flex-1 leading-tight";
      label.textContent = color.name || safeHex;

      card.appendChild(dot);
      card.appendChild(label);
      if (isSelected) {
        card.appendChild(createCheckIcon());
      }

      card.addEventListener("click", () => {
        state.selectedColorId = color.id;
        utils.safeSetItem(STORAGE_KEYS.SELECTED_COLOR_KEY, color.id);
        renderColorCards();
      });

      grid.appendChild(card);
    });
  }

  function clamp(num, min, max) {
    return Math.max(min, Math.min(max, num));
  }

  function syncSaveButtonLabel() {
    if (!dom.saveCustomColorBtn) return;
    dom.saveCustomColorBtn.textContent = editingColorId ? "Update Colour" : "Save Colour";
  }

  function syncHsvUI(updateHexInput = true) {
    const h = clamp(Number(hsvState.h) || 0, 0, 360);
    const s = clamp(Number(hsvState.s) || 0, 0, 100);
    const v = clamp(Number(hsvState.v) || 0, 0, 100);
    hsvState = { h, s, v };

    const hex = utils.normalizeHex(utils.hsvToHex(h, s, v), "#4F46E5");

    if (dom.hsvSvBox) {
      dom.hsvSvBox.style.backgroundColor = "hsl(" + Math.round(h) + ", 100%, 50%)";
    }
    if (dom.hsvSvCursor) {
      dom.hsvSvCursor.style.left = s + "%";
      dom.hsvSvCursor.style.top = (100 - v) + "%";
    }
    if (dom.hsvHueCursor) {
      dom.hsvHueCursor.style.left = (h / 360) * 100 + "%";
    }
    if (dom.colorPreviewSwatch) {
      dom.colorPreviewSwatch.style.backgroundColor = hex;
    }
    if (updateHexInput && dom.customColorHexInput) {
      dom.customColorHexInput.value = hex;
    }
  }

  function setHsvFromHex(hex, updateHexInput = true) {
    const safeHex = utils.normalizeHex(hex, "#4F46E5");
    const parsed = utils.hexToHsv(safeHex);
    if (parsed && typeof parsed.h === "number") {
      hsvState = {
        h: clamp(parsed.h, 0, 360),
        s: clamp(parsed.s, 0, 100),
        v: clamp(parsed.v, 0, 100)
      };
    }
    syncHsvUI(updateHexInput);
  }

  function renderManageColorsList() {
    const list = dom.customColorsManageList;
    if (!list) return;
    list.textContent = "";

    const palette = getPalette();

    palette.forEach((color) => {
      if (!color) return;
      const safeHex = utils.normalizeHex(color.hex, "#64748B");
      const isEditing = editingColorId === color.id;

      const row = document.createElement("div");
      row.className = [
        "flex items-center justify-between gap-2 px-2 py-1 rounded-md border text-[11px] transition",
        isEditing
          ? "border-indigo-600 bg-indigo-50 ring-1 ring-indigo-500 text-indigo-900"
          : "border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700"
      ].join(" ");

      const selectBtn = document.createElement("button");
      selectBtn.type = "button";
      selectBtn.className = "flex items-center gap-2 min-w-0 flex-1 text-left";
      selectBtn.title = isEditing
        ? "Cancel editing " + (color.name || safeHex)
        : "Click to edit " + (color.name || safeHex);

      const dot = document.createElement("span");
      dot.className = "w-3.5 h-3.5 rounded-full shrink-0 border border-slate-300";
      dot.style.backgroundColor = safeHex;

      const nameSpan = document.createElement("span");
      nameSpan.className = "font-semibold truncate flex-1";
      nameSpan.textContent = color.name || safeHex;

      const hexSpan = document.createElement("span");
      hexSpan.className = "text-[10px] font-mono text-slate-400 shrink-0";
      hexSpan.textContent = safeHex;

      selectBtn.appendChild(dot);
      selectBtn.appendChild(nameSpan);
      selectBtn.appendChild(hexSpan);

      if (isEditing) {
        const editBadge = document.createElement("span");
        editBadge.className = "text-[9px] font-bold uppercase text-indigo-600 bg-indigo-100 px-1 py-0.5 rounded shrink-0";
        editBadge.textContent = "Editing";
        selectBtn.appendChild(editBadge);
      }

      selectBtn.addEventListener("click", () => {
        if (editingColorId === color.id) {
          editingColorId = null;
          if (dom.customColorNameInput) dom.customColorNameInput.value = "";
        } else {
          editingColorId = color.id;
          if (dom.customColorNameInput) dom.customColorNameInput.value = color.name || "";
          setHsvFromHex(safeHex, true);
        }
        syncSaveButtonLabel();
        renderManageColorsList();
      });

      const deleteBtn = document.createElement("button");
      deleteBtn.type = "button";
      deleteBtn.setAttribute("aria-label", "Delete " + (color.name || safeHex));
      deleteBtn.className = [
        "w-5 h-5 rounded flex items-center justify-center text-xs font-bold leading-none shrink-0 transition",
        palette.length <= 1
          ? "text-slate-300 cursor-not-allowed"
          : "text-slate-400 hover:text-rose-600 hover:bg-rose-50"
      ].join(" ");
      deleteBtn.textContent = "×";
      deleteBtn.disabled = palette.length <= 1;

      deleteBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (state.colors.length <= 1) {
          utils.showToast("Keep at least 1 colour in palette.", "warning");
          return;
        }

        state.colors = state.colors.filter((item) => item.id !== color.id);
        if (editingColorId === color.id) {
          editingColorId = null;
          if (dom.customColorNameInput) dom.customColorNameInput.value = "";
          syncSaveButtonLabel();
        }
        if (state.selectedColorId === color.id) {
          state.selectedColorId = state.colors[0].id;
        }

        persistColors();
        renderColorCards();
        renderManageColorsList();
        utils.showToast("Colour removed.", "info");
      });

      row.appendChild(selectBtn);
      row.appendChild(deleteBtn);
      list.appendChild(row);
    });
  }

  function openColorModal() {
    if (!dom.colorModal) return;
    editingColorId = null;
    if (dom.customColorNameInput) {
      dom.customColorNameInput.value = "";
    }
    syncSaveButtonLabel();

    const selected = getSelectedColor();
    setHsvFromHex(selected.hex || "#4F46E5", true);
    renderManageColorsList();

    dom.colorModal.classList.remove("hidden");
    dom.colorModal.classList.add("flex");
  }

  function closeColorModal() {
    if (!dom.colorModal) return;
    dom.colorModal.classList.add("hidden");
    dom.colorModal.classList.remove("flex");
    editingColorId = null;
    syncSaveButtonLabel();
  }

  function bindPointerDrag(el, onPoint) {
    if (!el) return;
    let dragging = false;

    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      dragging = true;
      if (typeof el.setPointerCapture === "function") {
        try {
          el.setPointerCapture(e.pointerId);
        } catch (_) {}
      }
      onPoint(e);
    });

    el.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      onPoint(e);
    });

    const stopDrag = (e) => {
      if (!dragging) return;
      dragging = false;
      if (typeof el.releasePointerCapture === "function") {
        try {
          el.releasePointerCapture(e.pointerId);
        } catch (_) {}
      }
    };

    el.addEventListener("pointerup", stopDrag);
    el.addEventListener("pointercancel", stopDrag);
  }

  function handleSaveCustomColor() {
    const computedHex = utils.hsvToHex(hsvState.h, hsvState.s, hsvState.v);
    const inputHex = dom.customColorHexInput ? dom.customColorHexInput.value.trim() : "";
    const parsedInputHex = utils.normalizeHex(inputHex, "");
    const finalHex = parsedInputHex || utils.normalizeHex(computedHex, "#4F46E5");

    const rawName = dom.customColorNameInput ? dom.customColorNameInput.value.trim() : "";

    if (!Array.isArray(state.colors) || state.colors.length === 0) {
      state.colors = DEFAULT_COLORS.map((c) => ({ ...c }));
    }

    if (editingColorId) {
      const target = state.colors.find((c) => c.id === editingColorId);
      if (target) {
        target.hex = finalHex;
        target.name = rawName || target.name || finalHex;
        state.selectedColorId = target.id;
        persistColors();
        renderColorCards();
        closeColorModal();
        utils.showToast("Colour updated: " + target.name, "success");
        return;
      }
    }

    const newColor = {
      id: "c_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
      name: rawName || "Custom " + (state.colors.length + 1),
      hex: finalHex
    };
    state.colors.push(newColor);
    state.selectedColorId = newColor.id;
    persistColors();
    renderColorCards();
    closeColorModal();
    utils.showToast("Colour added: " + newColor.name, "success");
  }

  function handleResetColors() {
    state.colors = DEFAULT_COLORS.map((c) => ({ ...c }));
    if (!state.colors.some((c) => c.id === state.selectedColorId)) {
      state.selectedColorId = state.colors[0].id;
    }
    editingColorId = null;
    if (dom.customColorNameInput) {
      dom.customColorNameInput.value = "";
    }
    syncSaveButtonLabel();
    persistColors();
    setHsvFromHex(getSelectedColor().hex, true);
    renderColorCards();
    renderManageColorsList();
    utils.showToast("Default colours restored.", "info");
  }

  function bindModalEvents() {
    if (dom.customizeColorBtn) {
      dom.customizeColorBtn.addEventListener("click", openColorModal);
    }

    if (dom.closeColorModalBtn) {
      dom.closeColorModalBtn.addEventListener("click", closeColorModal);
    }

    if (dom.colorModal) {
      dom.colorModal.addEventListener("click", (e) => {
        if (e.target === dom.colorModal) {
          closeColorModal();
        }
      });
    }

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && dom.colorModal && !dom.colorModal.classList.contains("hidden")) {
        closeColorModal();
      }
    });

    bindPointerDrag(dom.hsvSvBox, (e) => {
      const rect = dom.hsvSvBox.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      const ratioX = clamp((e.clientX - rect.left) / rect.width, 0, 1);
      const ratioY = clamp((e.clientY - rect.top) / rect.height, 0, 1);
      hsvState.s = Math.round(ratioX * 100);
      hsvState.v = Math.round((1 - ratioY) * 100);
      syncHsvUI(true);
    });

    bindPointerDrag(dom.hsvHueBar, (e) => {
      const rect = dom.hsvHueBar.getBoundingClientRect();
      if (!rect || rect.width <= 0) return;
      const ratioX = clamp((e.clientX - rect.left) / rect.width, 0, 1);
      hsvState.h = Math.round(ratioX * 360);
      syncHsvUI(true);
    });

    if (dom.customColorHexInput) {
      dom.customColorHexInput.addEventListener("input", () => {
        const raw = dom.customColorHexInput.value.trim();
        if (/^#?[0-9a-fA-F]{6}$/.test(raw)) {
          const normalized = utils.normalizeHex(raw, "");
          if (normalized) {
            setHsvFromHex(normalized, false);
          }
        }
      });

      dom.customColorHexInput.addEventListener("change", () => {
        const raw = dom.customColorHexInput.value.trim();
        const normalized = utils.normalizeHex(raw, "");
        if (normalized) {
          setHsvFromHex(normalized, true);
        } else {
          syncHsvUI(true);
        }
      });
    }

    if (dom.saveCustomColorBtn) {
      dom.saveCustomColorBtn.addEventListener("click", handleSaveCustomColor);
    }

    if (dom.resetColorsBtn) {
      dom.resetColorsBtn.addEventListener("click", handleResetColors);
    }
  }

  function initColorPicker() {
    renderColorCards();
    bindModalEvents();
  }

  app.colorPicker = app.colorPicker || {};
  Object.assign(app.colorPicker, {
    getSelectedColor,
    renderColorCards,
    openColorModal,
    closeColorModal,
    initColorPicker
  });
})();
