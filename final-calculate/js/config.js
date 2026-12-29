(function () {
  "use strict";

  const STORAGE_KEYS = {
    ENTRIES_KEY: "stock_lot_entries_v1",
    COLORS_KEY: "stock_lot_colors_v1",
    SELECTED_COLOR_KEY: "stock_lot_selected_color_v1",
    LOT_PRESETS_KEY: "stock_lot_lot_presets_v1",
    SIZE_PRESETS_KEY: "stock_lot_size_presets_v1",
    QTY_PRESETS_KEY: "stock_lot_qty_presets_v1",
    TAB_KEY: "stock_lot_active_tab_v1",
    API_KEY: "stock_lot_gemini_api_key_v1",
    DRAFT_KEY: "stock_lot_draft_v1"
  };

  const PRESETS = {
    LOTS: ["1", "2", "3", "4", "5", "6", "7"],
    SIZES: ["XS", "S", "M", "L", "XL"],
    QTYS: ["60", "100", "120", "144"]
  };

  const DEFAULT_COLORS = [
    { id: "c1", name: "Light Blue", hex: "#D4EBF2" },
    { id: "c2", name: "White", hex: "#FFFFFF" },
    { id: "c3", name: "Black", hex: "#1E293B" },
    { id: "c4", name: "Navy", hex: "#1E3A8A" },
    { id: "c5", name: "Red", hex: "#DC2626" },
    { id: "c6", name: "Grey", hex: "#64748B" },
    { id: "c7", name: "Pink", hex: "#F472B6" },
    { id: "c8", name: "Beige", hex: "#E7D8C9" }
  ];

  const DOM_IDS = [
    // Hidden file inputs
    "cameraFileInput",
    "galleryFileInput",

    // Entry tab
    "installBanner",
    "installAppBtn",
    "tabEntry",
    "entryForm",
    "itemCategoryGroup",
    "scanBtn",
    "scanBtnText",
    "uploadBtn",
    "uploadBtnText",
    "lotInput",
    "lotPresetsContainer",
    "editLotPresetsBtn",
    "sizeInput",
    "sizePresetsContainer",
    "editSizePresetsBtn",
    "qtyInput",
    "qtyPresetsContainer",
    "editQuickQtyBtn",
    "clearQtyBtn",
    "backspaceQtyBtn",
    "saveEntryBtn",
    "customizeColorBtn",
    "colorCardsGrid",

    // Records tab
    "tabRecords",
    "linkedFileLabel",
    "saveExcelBtn",
    "saveSyncDot",
    "exportCsvBtn",
    "totalEntries",
    "todayQty",
    "totalQty",
    "searchInput",
    "clearSearchBtn",
    "searchBtn",
    "filterBtn",
    "filterActiveDot",
    "filterPanel",
    "filterItemSelect",
    "filterLotSelect",
    "filterSizeSelect",
    "filterColorSelect",
    "filterDateSelect",
    "resetFiltersBtn",
    "filterMatchCount",
    "clearAllBtn",
    "entriesBody",
    "emptyState",
    "emptyStateTitle",
    "emptyStateDesc",

    // Bottom navigation
    "navEntryBtn",
    "navRecordsBtn",
    "recordsBadge",

    // Camera modal
    "cameraModal",
    "closeCameraBtn",
    "cameraVideo",
    "cameraCanvas",
    "switchCameraBtn",
    "capturePhotoBtn",
    "openApiKeyFromCamBtn",

    // Color customizer modal
    "colorModal",
    "hsvSvBox",
    "hsvSvCursor",
    "hsvHueBar",
    "hsvHueCursor",
    "colorPreviewSwatch",
    "customColorHexInput",
    "customColorNameInput",
    "saveCustomColorBtn",
    "resetColorsBtn",
    "closeColorModalBtn",
    "customColorsManageList",

    // Shared presets editor modal
    "presetModal",
    "presetModalTitle",
    "presetModalDesc",
    "closePresetModalBtn",
    "cancelPresetModalBtn",
    "presetEditList",
    "newPresetInput",
    "addPresetBtn",
    "resetPresetBtn",
    "savePresetBtn",

    // Edit record modal
    "editRecordModal",
    "closeEditRecordModalBtn",
    "cancelEditRecordModalBtn",
    "saveEditRecordBtn",
    "editRecordLotInput",
    "editRecordSizeInput",
    "editRecordColorSelect",
    "editRecordColorDot",
    "editRecordQtyInput",

    // File sync modal
    "fileSyncModal",
    "closeFileSyncModalBtn",
    "cancelFileSyncModalBtn",
    "fileSyncSupportedBox",
    "fileSyncStatusText",
    "linkExistingFileBtn",
    "createSyncFileBtn",
    "unlinkFileBtn",
    "fileSyncUnsupportedBox",
    "fallbackDownloadCsvBtn",
    "shareCsvBtn",
    "importCsvBtn",
    "importCsvFileInput",

    // Gemini API key modal
    "apiKeyModal",
    "apiKeyModalInput",
    "saveApiKeyModalBtn",
    "cancelApiKeyModalBtn",
    "clearApiKeyModalBtn",

    // Confirmation modal & toasts
    "confirmModal",
    "confirmTitle",
    "confirmMessage",
    "confirmCancelBtn",
    "confirmOkBtn",
    "toastContainer"
  ];

  /**
   * Look up a DOM element by ID safely across browser and headless test contexts.
   * @param {string} id
   * @returns {HTMLElement | null}
   */
  function byId(id) {
    return typeof document !== "undefined" ? document.getElementById(id) : null;
  }

  const domCache = Object.create(null);
  const dom = {};

  // Cache elements lazily on first access so classic `defer` scripts and mocks both resolve reliably.
  DOM_IDS.forEach((id) => {
    Object.defineProperty(dom, id, {
      enumerable: true,
      configurable: true,
      get() {
        if (!domCache[id]) {
          const el = byId(id);
          if (el) {
            domCache[id] = el;
          }
          return el;
        }
        return domCache[id];
      },
      set(val) {
        domCache[id] = val || null;
      }
    });
  });

  window.StockEntryApp = {
    STORAGE_KEYS,
    PRESETS,
    DEFAULT_COLORS,
    byId,
    dom,
    state: {
      entries: [],
      colors: [],
      lotPresets: [...PRESETS.LOTS],
      sizePresets: [...PRESETS.SIZES],
      qtyPresets: [...PRESETS.QTYS],
      selectedColorId: "c1",
      selectedItem: "T-Shirt",
      activeTab: "entry",
      pendingConfirmCallback: null,
      cameraStream: null,
      currentFacingMode: "environment",
      syncedFileHandle: null,
      pendingOcrAfterKey: false
    },
    utils: {},
    presetsKeypad: {},
    colorPicker: {},
    cameraOcr: {},
    records: {},
    navigation: {}
  };
})();
