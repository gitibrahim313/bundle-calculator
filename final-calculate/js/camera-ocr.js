(function () {
  "use strict";

  const app = window.StockEntryApp;
  const { dom, state, STORAGE_KEYS, utils } = app;

  const GEMINI_OCR_URL =
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent";
  const MAX_OCR_ATTEMPTS = 4;

  let isOcrRunning = false;
  let pendingTriggerAction = null;
  let cameraRequestToken = 0;

  function getSavedApiKey() {
    const raw = utils.safeGetItem(STORAGE_KEYS.API_KEY, "");
    return typeof raw === "string" ? raw.trim() : "";
  }

  function clearSavedApiKey() {
    try {
      localStorage.removeItem(STORAGE_KEYS.API_KEY);
    } catch (_) {
      utils.safeSetItem(STORAGE_KEYS.API_KEY, "");
    }
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function stopStreamTracks(stream) {
    if (!stream || typeof stream.getTracks !== "function") return;
    stream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch (_) {
        // Ignore track stop errors on already-ended streams.
      }
    });
  }

  function stopLiveCamera() {
    cameraRequestToken += 1;
    if (state.cameraStream) {
      stopStreamTracks(state.cameraStream);
      state.cameraStream = null;
    }
    if (dom.cameraVideo) {
      dom.cameraVideo.srcObject = null;
    }
    if (dom.cameraModal) {
      dom.cameraModal.classList.add("hidden");
      dom.cameraModal.classList.remove("flex");
    }
  }

  function triggerFallbackCameraInput() {
    if (!dom.cameraFileInput) {
      utils.showToast("Camera input is unavailable.", "error");
      return;
    }
    dom.cameraFileInput.value = "";
    dom.cameraFileInput.click();
  }

  async function openLiveCamera(facingMode) {
    const targetMode = facingMode || state.currentFacingMode || "environment";
    state.currentFacingMode = targetMode;

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
      triggerFallbackCameraInput();
      return;
    }

    const requestToken = ++cameraRequestToken;

    if (state.cameraStream) {
      stopStreamTracks(state.cameraStream);
      state.cameraStream = null;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: targetMode },
          width: { ideal: 1280 },
          height: { ideal: 960 }
        },
        audio: false
      });

      if (requestToken !== cameraRequestToken) {
        stopStreamTracks(stream);
        return;
      }

      state.cameraStream = stream;

      if (dom.cameraVideo) {
        dom.cameraVideo.srcObject = stream;
        if (typeof dom.cameraVideo.play === "function") {
          await dom.cameraVideo.play().catch(() => {});
        }
      }

      if (dom.cameraModal) {
        dom.cameraModal.classList.remove("hidden");
        dom.cameraModal.classList.add("flex");
      }
    } catch (_) {
      if (requestToken !== cameraRequestToken) return;
      stopLiveCamera();
      triggerFallbackCameraInput();
    }
  }

  function switchCamera() {
    const nextMode = state.currentFacingMode === "environment" ? "user" : "environment";
    openLiveCamera(nextMode);
  }

  function captureFromCamera() {
    if (!dom.cameraVideo || !dom.cameraCanvas) return;

    const width = dom.cameraVideo.videoWidth;
    const height = dom.cameraVideo.videoHeight;

    if (!width || !height) {
      utils.showToast("Camera is still starting. Please wait a moment.", "info");
      return;
    }

    dom.cameraCanvas.width = width;
    dom.cameraCanvas.height = height;

    const ctx = dom.cameraCanvas.getContext("2d");
    if (!ctx) {
      utils.showToast("Unable to capture camera frame.", "error");
      return;
    }

    ctx.drawImage(dom.cameraVideo, 0, 0, width, height);
    const dataUrl = dom.cameraCanvas.toDataURL("image/jpeg", 0.9);
    const commaIdx = dataUrl.indexOf(",");
    const base64 = commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : "";

    stopLiveCamera();

    if (!base64) {
      utils.showToast("Failed to capture photo.", "error");
      return;
    }

    runLabelOcr(base64, "image/jpeg", "scan");
  }

  function openApiKeyModal(triggerAfterSave) {
    pendingTriggerAction = triggerAfterSave || null;
    state.pendingOcrAfterKey = Boolean(pendingTriggerAction);

    if (dom.apiKeyModalInput) {
      dom.apiKeyModalInput.value = getSavedApiKey();
    }
    if (dom.apiKeyModal) {
      dom.apiKeyModal.classList.remove("hidden");
      dom.apiKeyModal.classList.add("flex");
    }
    if (dom.apiKeyModalInput) {
      setTimeout(() => {
        dom.apiKeyModalInput.focus();
        dom.apiKeyModalInput.select();
      }, 20);
    }
  }

  function closeApiKeyModal(clearPending) {
    if (dom.apiKeyModal) {
      dom.apiKeyModal.classList.add("hidden");
      dom.apiKeyModal.classList.remove("flex");
    }
    if (clearPending !== false) {
      pendingTriggerAction = null;
      state.pendingOcrAfterKey = false;
    }
  }

  function handleSaveApiKey() {
    const rawKey = dom.apiKeyModalInput ? dom.apiKeyModalInput.value.trim() : "";
    if (!rawKey) {
      utils.showToast("Please enter a Gemini API key.", "warning");
      if (dom.apiKeyModalInput) dom.apiKeyModalInput.focus();
      return;
    }

    utils.safeSetItem(STORAGE_KEYS.API_KEY, rawKey);
    const actionToResume = pendingTriggerAction;
    closeApiKeyModal(true);
    utils.showToast("Gemini API key saved.", "success");

    if (actionToResume === "scan") {
      openLiveCamera(state.currentFacingMode);
    } else if (actionToResume === "upload" && dom.galleryFileInput) {
      dom.galleryFileInput.value = "";
      dom.galleryFileInput.click();
    }
  }

  function handleClearApiKey() {
    clearSavedApiKey();
    if (dom.apiKeyModalInput) {
      dom.apiKeyModalInput.value = "";
    }
    closeApiKeyModal(true);
    utils.showToast("Gemini API key cleared.", "info");
  }

  function compressImageDataUrl(dataUrl, fallbackMimeType, maxDimension = 1280) {
    return new Promise((resolve) => {
      const commaIdx = dataUrl.indexOf(",");
      const fallbackBase64 = commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : "";
      if (typeof Image === "undefined" || typeof document === "undefined") {
        resolve({ base64: fallbackBase64, mimeType: fallbackMimeType });
        return;
      }

      const img = new Image();
      img.onload = () => {
        try {
          const origW = img.naturalWidth || img.width;
          const origH = img.naturalHeight || img.height;
          if (!origW || !origH) {
            resolve({ base64: fallbackBase64, mimeType: fallbackMimeType });
            return;
          }

          const scale = Math.min(1, maxDimension / Math.max(origW, origH));
          const targetW = Math.max(1, Math.round(origW * scale));
          const targetH = Math.max(1, Math.round(origH * scale));
          const canvas = document.createElement("canvas");
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            resolve({ base64: fallbackBase64, mimeType: fallbackMimeType });
            return;
          }

          ctx.drawImage(img, 0, 0, targetW, targetH);
          const compressedUrl = canvas.toDataURL("image/jpeg", 0.84);
          const outComma = compressedUrl.indexOf(",");
          if (outComma !== -1) {
            resolve({ base64: compressedUrl.slice(outComma + 1), mimeType: "image/jpeg" });
            return;
          }
        } catch (_) {}
        resolve({ base64: fallbackBase64, mimeType: fallbackMimeType });
      };
      img.onerror = () => resolve({ base64: fallbackBase64, mimeType: fallbackMimeType });
      img.src = dataUrl;
    });
  }

  function handleFileInput(inputEl) {
    if (!inputEl || !inputEl.files || inputEl.files.length === 0) return;

    const file = inputEl.files[0];
    const triggerSource = inputEl === dom.galleryFileInput ? "upload" : "scan";

    if (file.type && !file.type.startsWith("image/")) {
      utils.showToast("Please choose a valid image file.", "error");
      inputEl.value = "";
      return;
    }

    const reader = new FileReader();
    reader.onload = async () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = result.indexOf(",");
      if (commaIdx === -1) {
        utils.showToast("Could not read the selected image.", "error");
        return;
      }

      const header = result.slice(0, commaIdx);
      const mimeMatch = header.match(/data:([^;]+);/i);
      const rawMimeType = file.type || (mimeMatch ? mimeMatch[1] : "image/jpeg");
      const prepared = await compressImageDataUrl(result, rawMimeType, 1280);

      runLabelOcr(prepared.base64, prepared.mimeType, triggerSource);
    };
    reader.onerror = () => {
      utils.showToast("Failed to load image file.", "error");
    };
    reader.readAsDataURL(file);
    inputEl.value = "";
  }

  function extractJsonPayload(rawText) {
    const cleaned = String(rawText || "")
      .replace(/```json\s*/gi, "")
      .replace(/```/g, "")
      .trim();

    if (!cleaned) {
      throw new Error("Empty OCR response from Gemini.");
    }

    let parsed;
    try {
      parsed = JSON.parse(cleaned);
    } catch (_) {
      const match = cleaned.match(/\{[\s\S]*\}/);
      if (!match) {
        throw new Error("Could not parse label fields from response.");
      }
      parsed = JSON.parse(match[0]);
    }

    if (Array.isArray(parsed)) {
      parsed = parsed[0] || {};
    }
    if (!parsed || typeof parsed !== "object") {
      throw new Error("Unexpected OCR JSON format.");
    }
    return parsed;
  }

  function normalizePositiveDigits(rawQty) {
    if (typeof rawQty === "number") {
      if (!Number.isFinite(rawQty) || rawQty <= 0) return "";
      return String(Math.round(rawQty)).slice(0, 5);
    }
    const str = String(rawQty ?? "").trim();
    if (!str || str.startsWith("-")) return "";
    const digits = str.replace(/\D+/g, "").replace(/^0+/, "").slice(0, 5);
    return digits && parseInt(digits, 10) > 0 ? digits : "";
  }

  function computeRetryDelayMs(response, attempt) {
    const retryAfter = response.headers ? response.headers.get("Retry-After") : null;
    if (retryAfter) {
      const seconds = Number(retryAfter);
      if (Number.isFinite(seconds) && seconds > 0) {
        return Math.min(Math.max(seconds * 1000, 500), 10000);
      }
    }
    return 800 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 250);
  }

  async function requestGeminiOcr(apiKey, base64, mimeType) {
    const endpoint = `${GEMINI_OCR_URL}?key=${encodeURIComponent(apiKey)}`;
    const prompt = [
      "Extract garment/cloth bundle label details from this image.",
      "Return ONLY valid JSON with these exact keys:",
      '{ "lot": string, "size": string, "qty": string }',
      "Rules:",
      "- lot: Lot or Line number (e.g. '2', '104', 'A1'). Use '' if unreadable.",
      "- size: Garment size in uppercase (e.g. 'XS', 'S', 'M', 'L', 'XL', 'XXL'). Use '' if unreadable.",
      "- qty: Quantity / pieces as positive digits only (e.g. '120'). Use '' if unreadable.",
      "Do not include markdown formatting or extra text."
    ].join("\n");

    const payload = {
      contents: [
        {
          parts: [
            { text: prompt },
            {
              inlineData: {
                mimeType: mimeType || "image/jpeg",
                data: base64
              }
            }
          ]
        }
      ],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: "application/json"
      }
    };

    for (let attempt = 1; attempt <= MAX_OCR_ATTEMPTS; attempt += 1) {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });

      if (response.status === 429 || (response.status >= 500 && response.status <= 599)) {
        if (attempt < MAX_OCR_ATTEMPTS) {
          await sleep(computeRetryDelayMs(response, attempt));
          continue;
        }
      }

      const data = await response.json().catch(() => null);

      if (!response.ok) {
        const apiMessage =
          data && data.error && data.error.message
            ? data.error.message
            : `Gemini API error (${response.status})`;
        const err = new Error(apiMessage);
        err.status = response.status;
        throw err;
      }

      return data;
    }

    throw new Error("OCR request failed after retries.");
  }

  function setOcrLoadingState(running, triggerSource) {
    isOcrRunning = running;
    const isUpload = triggerSource === "upload";

    [dom.scanBtn, dom.uploadBtn].forEach((btn) => {
      if (!btn) return;
      btn.disabled = running;
      btn.classList.toggle("opacity-60", running);
      btn.classList.toggle("cursor-not-allowed", running);
    });

    if (running) {
      if (isUpload && dom.uploadBtnText) {
        dom.uploadBtnText.textContent = "Reading...";
      } else if (!isUpload && dom.scanBtnText) {
        dom.scanBtnText.textContent = "Reading...";
      }
    } else {
      if (dom.scanBtnText) dom.scanBtnText.textContent = "Scan";
      if (dom.uploadBtnText) dom.uploadBtnText.textContent = "Upload";
    }
  }

  async function runLabelOcr(base64, mimeType, triggerSource) {
    if (isOcrRunning) return;
    if (!base64) {
      utils.showToast("No image data to scan.", "error");
      return;
    }

    const apiKey = getSavedApiKey();
    if (!apiKey) {
      openApiKeyModal(triggerSource === "upload" ? "upload" : "scan");
      return;
    }

    setOcrLoadingState(true, triggerSource);

    try {
      const data = await requestGeminiOcr(apiKey, base64, mimeType);
      const parts =
        data &&
        data.candidates &&
        data.candidates[0] &&
        data.candidates[0].content &&
        Array.isArray(data.candidates[0].content.parts)
          ? data.candidates[0].content.parts
          : [];
      const rawText = parts.map((part) => part.text || "").join("");
      const parsed = extractJsonPayload(rawText);

      const lot = String(parsed.lot ?? "").trim();
      const size = String(parsed.size ?? "").trim().toUpperCase();
      const qty = normalizePositiveDigits(parsed.qty);

      const filledSummary = [];
      if (lot && dom.lotInput) {
        dom.lotInput.value = lot;
        filledSummary.push(`Lot ${lot}`);
      }
      if (size && dom.sizeInput) {
        dom.sizeInput.value = size;
        filledSummary.push(`Size ${size}`);
      }
      if (qty && dom.qtyInput) {
        dom.qtyInput.value = qty;
        filledSummary.push(`Qty ${qty}`);
      }

      if (app.presetsKeypad) {
        if (typeof app.presetsKeypad.syncAllHighlights === "function") {
          app.presetsKeypad.syncAllHighlights();
        }
        if (typeof app.presetsKeypad.saveDraft === "function") {
          app.presetsKeypad.saveDraft();
        }
      }

      if (filledSummary.length > 0) {
        utils.showToast(`Label read: ${filledSummary.join(" · ")}`, "success");
      } else {
        utils.showToast("Could not detect Lot, Size, or Qty on label.", "warning");
      }
    } catch (err) {
      const status = err && err.status;
      const errMsg = (err && err.message) || "";
      const isApiKeyError =
        status === 401 ||
        status === 403 ||
        (status === 400 && /api[_ ]?key/i.test(errMsg));

      if (isApiKeyError) {
        utils.showToast("Gemini API key is invalid. Please update your key.", "error");
        openApiKeyModal(null);
      } else {
        utils.showToast(errMsg || "Failed to read label from image.", "error");
      }
    } finally {
      setOcrLoadingState(false, triggerSource);
    }
  }

  function handleScanButtonClick() {
    if (isOcrRunning) return;
    if (!getSavedApiKey()) {
      openApiKeyModal("scan");
      return;
    }
    openLiveCamera(state.currentFacingMode);
  }

  function handleUploadButtonClick() {
    if (isOcrRunning) return;
    if (!getSavedApiKey()) {
      openApiKeyModal("upload");
      return;
    }
    if (!dom.galleryFileInput) {
      utils.showToast("Upload input is unavailable.", "error");
      return;
    }
    dom.galleryFileInput.value = "";
    dom.galleryFileInput.click();
  }

  function initCameraOcr() {
    if (dom.scanBtn) {
      dom.scanBtn.addEventListener("click", handleScanButtonClick);
    }
    if (dom.uploadBtn) {
      dom.uploadBtn.addEventListener("click", handleUploadButtonClick);
    }
    if (dom.cameraFileInput) {
      dom.cameraFileInput.addEventListener("change", () => {
        handleFileInput(dom.cameraFileInput);
      });
    }
    if (dom.galleryFileInput) {
      dom.galleryFileInput.addEventListener("change", () => {
        handleFileInput(dom.galleryFileInput);
      });
    }
    if (dom.closeCameraBtn) {
      dom.closeCameraBtn.addEventListener("click", stopLiveCamera);
    }
    if (dom.switchCameraBtn) {
      dom.switchCameraBtn.addEventListener("click", switchCamera);
    }
    if (dom.capturePhotoBtn) {
      dom.capturePhotoBtn.addEventListener("click", captureFromCamera);
    }
    if (dom.openApiKeyFromCamBtn) {
      dom.openApiKeyFromCamBtn.addEventListener("click", () => {
        stopLiveCamera();
        openApiKeyModal("scan");
      });
    }
    if (dom.saveApiKeyModalBtn) {
      dom.saveApiKeyModalBtn.addEventListener("click", handleSaveApiKey);
    }
    if (dom.cancelApiKeyModalBtn) {
      dom.cancelApiKeyModalBtn.addEventListener("click", () => {
        closeApiKeyModal(true);
      });
    }
    if (dom.clearApiKeyModalBtn) {
      dom.clearApiKeyModalBtn.addEventListener("click", handleClearApiKey);
    }
    if (dom.apiKeyModalInput) {
      dom.apiKeyModalInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          handleSaveApiKey();
        }
      });
    }
    if (dom.apiKeyModal) {
      dom.apiKeyModal.addEventListener("click", (event) => {
        if (event.target === dom.apiKeyModal) {
          closeApiKeyModal(true);
        }
      });
    }

    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      if (dom.apiKeyModal && !dom.apiKeyModal.classList.contains("hidden")) {
        closeApiKeyModal(true);
      } else if (dom.cameraModal && !dom.cameraModal.classList.contains("hidden")) {
        stopLiveCamera();
      }
    });
  }

  app.cameraOcr = {
    stopLiveCamera,
    openLiveCamera,
    switchCamera,
    captureFromCamera,
    handleFileInput,
    runLabelOcr,
    openApiKeyModal,
    closeApiKeyModal,
    initCameraOcr
  };
})();
