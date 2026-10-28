import {
  targetShutterDenominator,
  formatShutterSpeed,
  requiredNdStops,
  findClosestNdFilter,
  findNextStrongerNdFilter,
  resultingShutterDenominator,
  formatNdFilter,
  formatEv,
  parseNumericInput,
  parseAperture,
  parseIso,
  parseEv,
  validateNumericInput,
  validateEvInput,
  validateApertureInput,
  ND_FILTERS,
  LIGHTING_PRESETS,
  STANDARD_FPS,
  STANDARD_APERTURES,
} from "./nd-filter-calc.js";

var currentMode = "find-nd";
var selectedLightingPreset = null;
var selectedFpsPreset = null;
var selectedAperturePreset = null;

function init() {
  renderModeButtons();
  renderLightingPresets();
  renderFpsPresets();
  renderAperturePresets();
  renderInputs();
  updateResult();
}

function renderModeButtons() {
  var container = document.querySelector(".calc-mode");
  container.innerHTML = "";
  var modes = [
    { id: "find-nd", label: "Find ND Filter" },
    { id: "check-exposure", label: "Check Exposure" },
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
        renderModeButtons();
        renderInputs();
        updateResult();
      };
    }(modes[i].id));
    container.appendChild(btn);
  }
}

function renderLightingPresets() {
  var container = document.getElementById("lighting-presets");
  if (!container) return;
  container.innerHTML = "";
  for (var i = 0; i < LIGHTING_PRESETS.length; i++) {
    var btn = document.createElement("button");
    btn.textContent = LIGHTING_PRESETS[i].label + " (EV " + LIGHTING_PRESETS[i].ev + ")";
    btn.setAttribute("data-index", String(i));
    if (selectedLightingPreset === i) btn.className = "selected";
    btn.addEventListener("click", function (idx) {
      return function () {
        selectedLightingPreset = idx;
        setInputValue("input-ev", String(LIGHTING_PRESETS[idx].ev));
        renderLightingPresets();
        updateResult();
      };
    }(i));
    container.appendChild(btn);
  }
}

function renderFpsPresets() {
  var container = document.getElementById("fps-presets");
  if (!container) return;
  container.innerHTML = "";
  for (var i = 0; i < STANDARD_FPS.length; i++) {
    var btn = document.createElement("button");
    var label = STANDARD_FPS[i] % 1 === 0 ? String(STANDARD_FPS[i]) : STANDARD_FPS[i].toFixed(3);
    btn.textContent = label + " fps";
    btn.setAttribute("data-index", String(i));
    if (selectedFpsPreset === i) btn.className = "selected";
    btn.addEventListener("click", function (idx) {
      return function () {
        selectedFpsPreset = idx;
        setInputValue("input-fps", String(STANDARD_FPS[idx]));
        renderFpsPresets();
        updateResult();
      };
    }(i));
    container.appendChild(btn);
  }
}

function renderAperturePresets() {
  var container = document.getElementById("aperture-presets");
  if (!container) return;
  container.innerHTML = "";
  for (var i = 0; i < STANDARD_APERTURES.length; i++) {
    var btn = document.createElement("button");
    btn.textContent = "f/" + STANDARD_APERTURES[i];
    btn.setAttribute("data-index", String(i));
    if (selectedAperturePreset === i) btn.className = "selected";
    btn.addEventListener("click", function (idx) {
      return function () {
        selectedAperturePreset = idx;
        setInputValue("input-aperture", String(STANDARD_APERTURES[idx]));
        renderAperturePresets();
        updateResult();
      };
    }(i));
    container.appendChild(btn);
  }
}

function renderInputs() {
  var container = document.getElementById("inputs-container");
  container.innerHTML = "";

  if (currentMode === "find-nd") {
    container.innerHTML =
      '<div class="preset-section">' +
        '<div class="preset-label">Lighting condition</div>' +
        '<div id="lighting-presets" class="preset-buttons"></div>' +
      '</div>' +
      '<div class="input-group">' +
        '<label for="input-ev">Scene EV (at ISO 100)</label>' +
        '<input type="text" id="input-ev" placeholder="e.g. 14" inputmode="decimal" />' +
      '</div>' +
      '<div class="preset-section">' +
        '<div class="preset-label">Frame rate</div>' +
        '<div id="fps-presets" class="preset-buttons"></div>' +
      '</div>' +
      '<div class="input-group">' +
        '<label for="input-fps">Frame rate (fps)</label>' +
        '<input type="text" id="input-fps" placeholder="e.g. 25" inputmode="decimal" />' +
      '</div>' +
      '<div class="preset-section">' +
        '<div class="preset-label">Aperture</div>' +
        '<div id="aperture-presets" class="preset-buttons"></div>' +
      '</div>' +
      '<div class="input-group">' +
        '<label for="input-aperture">Aperture (f-number)</label>' +
        '<input type="text" id="input-aperture" placeholder="e.g. 2.8" inputmode="decimal" />' +
      '</div>' +
      '<div class="input-group">' +
        '<label for="input-iso">ISO</label>' +
        '<input type="text" id="input-iso" placeholder="e.g. 100" inputmode="numeric" />' +
      '</div>';
  } else if (currentMode === "check-exposure") {
    container.innerHTML =
      '<div class="input-group">' +
        '<label for="input-ev">Scene EV (at ISO 100)</label>' +
        '<input type="text" id="input-ev" placeholder="e.g. 14" inputmode="decimal" />' +
      '</div>' +
      '<div class="input-group">' +
        '<label for="input-aperture">Aperture (f-number)</label>' +
        '<input type="text" id="input-aperture" placeholder="e.g. 2.8" inputmode="decimal" />' +
      '</div>' +
      '<div class="input-group">' +
        '<label for="input-iso">ISO</label>' +
        '<input type="text" id="input-iso" placeholder="e.g. 100" inputmode="numeric" />' +
      '</div>' +
      '<div class="input-group">' +
        '<label for="input-nd">ND filter</label>' +
        '<select id="input-nd"></select>' +
      '</div>';
  }

  renderNdSelect();
  attachInputListeners();
  if (currentMode === "find-nd") {
    renderLightingPresets();
    renderFpsPresets();
    renderAperturePresets();
  }
}

function renderNdSelect() {
  var select = document.getElementById("input-nd");
  if (!select) return;
  select.innerHTML = '<option value="0">No ND filter</option>';
  for (var i = 0; i < ND_FILTERS.length; i++) {
    var opt = document.createElement("option");
    opt.value = String(ND_FILTERS[i].stops);
    opt.textContent = formatNdFilter(ND_FILTERS[i]);
    select.appendChild(opt);
  }
  select.style.cssText = "width:100%;padding:8px 12px;background:#1e1e1e;color:#e0e0e0;border:1px solid #333;border-radius:6px;font-size:14px;outline:none;";
  select.addEventListener("change", function () {
    updateResult();
  });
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
  var evEl = document.getElementById("input-ev");
  var fpsEl = document.getElementById("input-fps");
  var apertureEl = document.getElementById("input-aperture");
  var isoEl = document.getElementById("input-iso");

  if (evEl) toggleInvalid(evEl, validateEvInput(evEl.value));
  if (fpsEl) toggleInvalid(fpsEl, validateNumericInput(fpsEl.value));
  if (apertureEl) toggleInvalid(apertureEl, validateApertureInput(apertureEl.value));
  if (isoEl) toggleInvalid(isoEl, validateNumericInput(isoEl.value));
}

function toggleInvalid(el, errorMsg) {
  if (errorMsg) {
    el.classList.add("invalid");
  } else {
    el.classList.remove("invalid");
  }
}

function setInputValue(id, value) {
  var el = document.getElementById(id);
  if (el) {
    el.value = value;
    el.classList.remove("invalid");
  }
}

function updateResult() {
  var container = document.getElementById("result-container");

  if (currentMode === "find-nd") {
    updateFindNdResult(container);
  } else if (currentMode === "check-exposure") {
    updateCheckExposureResult(container);
  }
}

function updateFindNdResult(container) {
  var ev = parseEv(getVal("input-ev"));
  var fps = parseNumericInput(getVal("input-fps"));
  var aperture = parseAperture(getVal("input-aperture"));
  var iso = parseIso(getVal("input-iso"));

  if (ev === null || fps === null || aperture === null || iso === null) {
    showPlaceholder(container, "Enter scene EV, frame rate, aperture, and ISO to find the right ND filter");
    return;
  }

  var shutterDen = targetShutterDenominator(fps);
  var stops = requiredNdStops(ev, fps, aperture, iso);

  if (stops === null || stops <= 0.3) {
    var html =
      '<div class="result-label">Result</div>' +
      '<div class="result-value">No ND filter needed</div>' +
      '<div class="result-secondary">Scene is not overexposed at ' + formatShutterSpeed(shutterDen) + ', f/' + aperture + ', ISO ' + iso + '</div>' +
      '<div class="result-info">Current exposure is within range</div>';
    container.innerHTML = html;
    return;
  }

  var closest = findClosestNdFilter(stops);
  var nextStronger = findNextStrongerNdFilter(stops);
  var actualShutterDen = closest ? resultingShutterDenominator(ev, aperture, iso, closest.stops) : null;

  var html =
    '<div class="result-label">Required ND Filter</div>' +
    '<div class="result-value">' + (closest ? formatNdFilter(closest) : "None") + '</div>' +
    '<div class="result-secondary">Exact reduction needed: ' + stops.toFixed(1) + ' stops</div>' +
    '<div class="result-secondary">Target shutter (180\u00B0 rule): ' + formatShutterSpeed(shutterDen) + '</div>';

  if (nextStronger && closest && nextStronger.label !== closest.label) {
    html += '<div class="result-secondary">Next stronger option: ' + formatNdFilter(nextStronger) + '</div>';
  }

  if (actualShutterDen !== null) {
    var shutterMatch = actualShutterDen === shutterDen;
    if (shutterMatch) {
      html += '<div class="result-match">\u2713 Achieves target shutter speed</div>';
    } else {
      html += '<div class="result-warning">\u26A0 Actual shutter: ' + formatShutterSpeed(actualShutterDen) + ' (target: ' + formatShutterSpeed(shutterDen) + ')</div>';
    }
  }

  container.innerHTML = html;
}

function updateCheckExposureResult(container) {
  var ev = parseEv(getVal("input-ev"));
  var aperture = parseAperture(getVal("input-aperture"));
  var iso = parseIso(getVal("input-iso"));
  var ndSelect = document.getElementById("input-nd");
  var ndStops = ndSelect ? parseFloat(ndSelect.value) : 0;

  if (ev === null || aperture === null || iso === null) {
    showPlaceholder(container, "Enter scene EV, aperture, ISO, and select an ND filter to check exposure");
    return;
  }

  var sceneEvActual = ev - Math.log2(iso / 100);
  var shutterDen = resultingShutterDenominator(ev, aperture, iso, ndStops);

  if (shutterDen === null) {
    showPlaceholder(container, "Invalid combination \u2014 check your inputs");
    return;
  }

  var fpsEstimate = shutterDen / 2;
  var closestFps = null;
  var closestFpsDiff = Infinity;
  for (var i = 0; i < STANDARD_FPS.length; i++) {
    var diff = Math.abs(STANDARD_FPS[i] - fpsEstimate);
    if (diff < closestFpsDiff) {
      closestFpsDiff = diff;
      closestFps = STANDARD_FPS[i];
    }
  }

  var html =
    '<div class="result-label">Resulting Shutter Speed</div>' +
    '<div class="result-value">' + formatShutterSpeed(shutterDen) + '</div>' +
    '<div class="result-secondary">Effective EV after ND: ' + formatEv(sceneEvActual - ndStops) + '</div>';

  if (closestFps !== null) {
    var idealDen = Math.round(2 * closestFps);
    html += '<div class="result-secondary">Closest 180\u00B0 rule match: ' + closestFps + ' fps (target: ' + formatShutterSpeed(idealDen) + ')</div>';
    if (shutterDen === idealDen) {
      html += '<div class="result-match">\u2713 Perfect 180\u00B0 shutter match</div>';
    } else {
      var diffStops = Math.abs(Math.log2(shutterDen / idealDen));
      if (diffStops < 0.5) {
        html += '<div class="result-info">Within 0.5 stop of ideal</div>';
      } else {
        html += '<div class="result-warning">\u26A0 ' + diffStops.toFixed(1) + ' stops from ideal 180\u00B0 shutter</div>';
      }
    }
  }

  container.innerHTML = html;
}

function showPlaceholder(container, msg) {
  container.innerHTML =
    '<div class="result-secondary" style="color:#666;font-style:italic">' + msg + '</div>';
}

function getVal(id) {
  var el = document.getElementById(id);
  return el ? el.value : "";
}

init();
