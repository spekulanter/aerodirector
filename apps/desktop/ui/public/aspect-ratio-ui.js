// Aspect Ratio Calculator — UI controller
import {
  COMMON_RATIOS,
  simplifyRatio,
  formatRatio,
  ratioToDecimal,
  formatDecimal,
  identifyRatio,
  computeMatchingHeight,
  computeMatchingWidth,
  parseDimension,
  parseRatioComponent,
  validateDimensionInput,
  validateRatioInput,
} from "./aspect-ratio-calc.js";

var currentMode = "simplify";
var selectedPreset = null;

function formatRatioLabel(rw, rh) {
  if (Number.isInteger(rw) && Number.isInteger(rh)) return rw + ":" + rh;
  return formatDecimal(rw) + ":" + formatDecimal(rh);
}

function scalePresetToPixels(preset) {
  if (Number.isInteger(preset.w) && Number.isInteger(preset.h)) {
    return { w: preset.w, h: preset.h };
  }
  return { w: Math.round(preset.w * 1000), h: Math.round(preset.h * 1000) };
}

function init() {
  renderModeButtons();
  renderPresets();
  renderInputs();
  updateResult();
}

function renderModeButtons() {
  var container = document.querySelector(".calc-mode");
  container.innerHTML = "";
  var modes = [
    { id: "simplify", label: "Simplify" },
    { id: "compute", label: "Compute" },
    { id: "identify", label: "Identify" },
  ];
  for (var i = 0; i < modes.length; i++) {
    var btn = document.createElement("button");
    btn.textContent = modes[i].label;
    btn.id = "mode-" + modes[i].id;
    btn.setAttribute("aria-pressed", modes[i].id === currentMode ? "true" : "false");
    if (modes[i].id === currentMode) btn.className = "active";
    btn.addEventListener("click", function (mode) {
      return function () {
        currentMode = mode;
        selectedPreset = null;
        renderModeButtons();
        renderPresets();
        renderInputs();
        updateResult();
      };
    }(modes[i].id));
    container.appendChild(btn);
  }
}

function renderPresets() {
  var container = document.querySelector(".ratio-presets");
  container.innerHTML = "";
  for (var i = 0; i < COMMON_RATIOS.length; i++) {
    var btn = document.createElement("button");
    btn.textContent = COMMON_RATIOS[i].label;
    btn.setAttribute("data-index", String(i));
    if (selectedPreset !== null && selectedPreset === i) {
      btn.className = "selected";
    }
    btn.addEventListener("click", function (idx) {
      return function () {
        selectedPreset = idx;
        applyPreset(idx);
        renderPresets();
        updateResult();
      };
    }(i));
    container.appendChild(btn);
  }
}

function applyPreset(idx) {
  var preset = COMMON_RATIOS[idx];
  if (!preset) return;

  if (currentMode === "simplify") {
    var px = scalePresetToPixels(preset);
    setInputValue("input-w", String(px.w));
    setInputValue("input-h", String(px.h));
  } else if (currentMode === "compute") {
    setInputValue("ratio-w", String(preset.w));
    setInputValue("ratio-h", String(preset.h));
  } else if (currentMode === "identify") {
    var px = scalePresetToPixels(preset);
    setInputValue("input-w", String(px.w));
    setInputValue("input-h", String(px.h));
  }
}

function setInputValue(id, value) {
  var el = document.getElementById(id);
  if (el) {
    el.value = value;
    el.classList.remove("invalid");
  }
}

function renderInputs() {
  var container = document.getElementById("inputs-container");
  container.innerHTML = "";

  if (currentMode === "simplify") {
    container.innerHTML =
      '<div class="input-row">' +
        '<div class="input-group">' +
          '<label for="input-w">Width (px)</label>' +
          '<input type="text" id="input-w" placeholder="e.g. 1920" inputmode="numeric" />' +
        '</div>' +
        '<div class="input-group">' +
          '<label for="input-h">Height (px)</label>' +
          '<input type="text" id="input-h" placeholder="e.g. 1080" inputmode="numeric" />' +
        '</div>' +
      '</div>';
  } else if (currentMode === "compute") {
    container.innerHTML =
      '<div class="input-row">' +
        '<div class="input-group">' +
          '<label for="ratio-w">Ratio W</label>' +
          '<input type="text" id="ratio-w" placeholder="e.g. 16" inputmode="decimal" />' +
        '</div>' +
        '<div class="input-group">' +
          '<label for="ratio-h">Ratio H</label>' +
          '<input type="text" id="ratio-h" placeholder="e.g. 9" inputmode="decimal" />' +
        '</div>' +
      '</div>' +
      '<div class="input-row">' +
        '<div class="input-group">' +
          '<label for="known-width">Width (px, optional)</label>' +
          '<input type="text" id="known-width" placeholder="e.g. 1920" inputmode="numeric" />' +
        '</div>' +
        '<div class="input-group">' +
          '<label for="known-height">Height (px, optional)</label>' +
          '<input type="text" id="known-height" placeholder="e.g. 1080" inputmode="numeric" />' +
        '</div>' +
      '</div>';
  } else if (currentMode === "identify") {
    container.innerHTML =
      '<div class="input-row">' +
        '<div class="input-group">' +
          '<label for="input-w">Width (px)</label>' +
          '<input type="text" id="input-w" placeholder="e.g. 1920" inputmode="numeric" />' +
        '</div>' +
        '<div class="input-group">' +
          '<label for="input-h">Height (px)</label>' +
          '<input type="text" id="input-h" placeholder="e.g. 1080" inputmode="numeric" />' +
        '</div>' +
      '</div>';
  }

  attachInputListeners();
}

function attachInputListeners() {
  var inputs = document.querySelectorAll("#inputs-container input");
  for (var i = 0; i < inputs.length; i++) {
    inputs[i].addEventListener("input", function () {
      validateCurrentInputs();
      updateResult();
    });
  }
}

function validateCurrentInputs() {
  if (currentMode === "simplify" || currentMode === "identify") {
    var wEl = document.getElementById("input-w");
    var hEl = document.getElementById("input-h");
    if (wEl) toggleInvalid(wEl, validateDimensionInput(wEl.value));
    if (hEl) toggleInvalid(hEl, validateDimensionInput(hEl.value));
  } else if (currentMode === "compute") {
    var rwEl = document.getElementById("ratio-w");
    var rhEl = document.getElementById("ratio-h");
    var kwEl = document.getElementById("known-width");
    var khEl = document.getElementById("known-height");
    if (rwEl) toggleInvalid(rwEl, validateRatioInput(rwEl.value));
    if (rhEl) toggleInvalid(rhEl, validateRatioInput(rhEl.value));
    if (kwEl && kwEl.value.trim()) toggleInvalid(kwEl, validateDimensionInput(kwEl.value));
    if (khEl && khEl.value.trim()) toggleInvalid(khEl, validateDimensionInput(khEl.value));
  }
}

function toggleInvalid(el, errorMsg) {
  if (errorMsg) {
    el.classList.add("invalid");
  } else {
    el.classList.remove("invalid");
  }
}

function updateResult() {
  var container = document.getElementById("result-container");

  if (currentMode === "simplify") {
    var w = parseDimension(getVal("input-w"));
    var h = parseDimension(getVal("input-h"));
    if (w === null || h === null) {
      showPlaceholder("Enter width and height to see the simplified ratio");
      return;
    }
    var simplified = simplifyRatio(w, h);
    var decimal = ratioToDecimal(w, h);
    var match = identifyRatio(decimal);
    var html =
      '<div class="result-label">Simplified Ratio</div>' +
      '<div class="result-value">' + formatRatio(simplified) + '</div>' +
      '<div class="result-secondary">Decimal: ' + formatDecimal(decimal) + '</div>';
    if (match) {
      html += '<div class="result-match">\u2713 Matches ' + match.label + '</div>';
    } else {
      html += '<div class="result-no-match">No standard match</div>';
    }
    container.innerHTML = html;
  } else if (currentMode === "compute") {
    var rw = parseRatioComponent(getVal("ratio-w"));
    var rh = parseRatioComponent(getVal("ratio-h"));
    var kwInput = getVal("known-width").trim();
    var khInput = getVal("known-height").trim();
    var kw = parseDimension(kwInput);
    var kh = parseDimension(khInput);

    if (rw === null || rh === null) {
      showPlaceholder("Enter a ratio and one dimension to compute the other");
      return;
    }

    if (kwInput && kw === null) {
      showPlaceholder("Width must be a positive integer");
      return;
    }
    if (khInput && kh === null) {
      showPlaceholder("Height must be a positive integer");
      return;
    }

    var html = "";
    if (kw !== null) {
      var computedH = computeMatchingHeight(kw, rw, rh);
      if (computedH !== null) {
        html +=
          '<div class="result-label">Matching Height</div>' +
          '<div class="result-value">' + computedH.toLocaleString("en-US") + ' px</div>' +
          '<div class="result-secondary">at ' + formatDecimal(rw / rh) + ' ratio (' + formatRatioLabel(rw, rh) + ')</div>';
      }
    }
    if (kh !== null) {
      var computedW = computeMatchingWidth(kh, rw, rh);
      if (computedW !== null) {
        if (html) html += '<div style="margin-top:12px"></div>';
        html +=
          '<div class="result-label">Matching Width</div>' +
          '<div class="result-value">' + computedW.toLocaleString("en-US") + ' px</div>' +
          '<div class="result-secondary">at ' + formatDecimal(rw / rh) + ' ratio (' + formatRatioLabel(rw, rh) + ')</div>';
      }
    }
    if (!html) {
      showPlaceholder("Enter a width or height to compute the matching dimension");
      return;
    }
    container.innerHTML = html;
  } else if (currentMode === "identify") {
    var w = parseDimension(getVal("input-w"));
    var h = parseDimension(getVal("input-h"));
    if (w === null || h === null) {
      showPlaceholder("Enter width and height to identify the aspect ratio");
      return;
    }
    var decimal = ratioToDecimal(w, h);
    var match = identifyRatio(decimal);
    var simplified = simplifyRatio(w, h);
    var html =
      '<div class="result-label">Aspect Ratio</div>' +
      '<div class="result-value">' + formatDecimal(decimal) + ':1</div>' +
      '<div class="result-secondary">Simplified: ' + formatRatio(simplified) + '</div>';
    if (match) {
      html += '<div class="result-match">\u2713 Standard ratio: ' + match.label + '</div>';
    } else {
      html += '<div class="result-no-match">Non-standard ratio</div>';
    }
    container.innerHTML = html;
  }
}

function showPlaceholder(msg) {
  var container = document.getElementById("result-container");
  container.innerHTML =
    '<div class="result-secondary" style="color:#666;font-style:italic">' + msg + '</div>';
}

function getVal(id) {
  var el = document.getElementById(id);
  return el ? el.value : "";
}

init();
