// Depth of Field Calculator — UI logic
import {
  SENSOR_PRESETS,
  DEFAULT_COC_RESOLUTION,
  depthOfField,
  formatDistance,
  formatCoC,
  parsePositiveNumber,
} from "./dof-calc.js";

var els = {};

function init() {
  els.sensorSelect = document.getElementById("sensor-select");
  els.sensorWidth = document.getElementById("sensor-width");
  els.sensorHeight = document.getElementById("sensor-height");
  els.focalLength = document.getElementById("focal-length");
  els.fNumber = document.getElementById("f-number");
  els.focusDistance = document.getElementById("focus-distance");
  els.resolution = document.getElementById("resolution");
  els.calcBtn = document.getElementById("calc-btn");
  els.resetBtn = document.getElementById("reset-btn");
  els.resultBox = document.getElementById("result-box");
  els.errorBox = document.getElementById("error-box");
  els.nearVal = document.getElementById("near-val");
  els.farVal = document.getElementById("far-val");
  els.totalVal = document.getElementById("total-val");
  els.hyperfocalVal = document.getElementById("hyperfocal-val");
  els.cocVal = document.getElementById("coc-val");

  populateSensorPresets();
  els.sensorSelect.addEventListener("change", onSensorPresetChange);
  els.calcBtn.addEventListener("click", calculate);
  els.resetBtn.addEventListener("click", resetForm);

  // Enter key triggers calculation from any input
  document.querySelectorAll("input").forEach(function (inp) {
    inp.addEventListener("keydown", function (e) {
      if (e.key === "Enter") calculate();
    });
  });

  // Set defaults
  els.focalLength.value = "50";
  els.fNumber.value = "2.8";
  els.focusDistance.value = "2000";
  els.resolution.value = String(DEFAULT_COC_RESOLUTION);
  calculate();
}

function populateSensorPresets() {
  SENSOR_PRESETS.forEach(function (p, i) {
    var opt = document.createElement("option");
    opt.value = String(i);
    opt.textContent = p.label;
    els.sensorSelect.appendChild(opt);
  });
  var custom = document.createElement("option");
  custom.value = "custom";
  custom.textContent = "Custom";
  els.sensorSelect.appendChild(custom);
  els.sensorSelect.value = "0";
}

function onSensorPresetChange() {
  var idx = els.sensorSelect.value;
  var isCustom = idx === "custom";
  els.sensorWidth.readOnly = !isCustom;
  els.sensorHeight.readOnly = !isCustom;
  if (!isCustom) {
    var preset = SENSOR_PRESETS[parseInt(idx, 10)];
    els.sensorWidth.value = String(preset.width);
    els.sensorHeight.value = String(preset.height);
  } else {
    els.sensorWidth.value = "";
    els.sensorHeight.value = "";
    els.sensorWidth.focus();
  }
}

function getSensorDimensions() {
  var idx = els.sensorSelect.value;
  if (idx !== "custom") {
    var preset = SENSOR_PRESETS[parseInt(idx, 10)];
    return { width: preset.width, height: preset.height };
  }
  return {
    width: parsePositiveNumber(els.sensorWidth.value),
    height: parsePositiveNumber(els.sensorHeight.value),
  };
}

function calculate() {
  els.errorBox.style.display = "none";
  els.resultBox.style.display = "none";

  var sensor = getSensorDimensions();
  var focalLength = parsePositiveNumber(els.focalLength.value);
  var fNumber = parsePositiveNumber(els.fNumber.value);
  var focusDistance = parsePositiveNumber(els.focusDistance.value);
  var resolution = parsePositiveNumber(els.resolution.value);

  if (isNaN(sensor.width) || isNaN(sensor.height)) {
    showError("Enter valid sensor width and height in mm.");
    return;
  }
  if (isNaN(focalLength)) {
    showError("Enter a valid focal length in mm.");
    return;
  }
  if (isNaN(fNumber)) {
    showError("Enter a valid f-number (e.g. 2.8, 8, 11).");
    return;
  }
  if (isNaN(focusDistance)) {
    showError("Enter a valid focus distance in mm.");
    return;
  }
  if (isNaN(resolution)) {
    resolution = DEFAULT_COC_RESOLUTION;
  }
  if (focusDistance <= focalLength) {
    showError("Focus distance must be greater than focal length.");
    return;
  }

  var result = depthOfField(focalLength, fNumber, focusDistance, sensor.width, sensor.height, resolution);

  if (isNaN(result.near)) {
    showError("Calculation failed — check input values.");
    return;
  }

  els.nearVal.textContent = formatDistance(result.near);
  els.farVal.textContent = formatDistance(result.far);
  els.totalVal.textContent = isFinite(result.total) ? formatDistance(result.total) : "∞";
  els.hyperfocalVal.textContent = formatDistance(result.hyperfocal);
  els.cocVal.textContent = formatCoC(result.coc);

  els.resultBox.style.display = "block";
}

function showError(msg) {
  els.errorBox.textContent = msg;
  els.errorBox.style.display = "block";
}

function resetForm() {
  els.sensorSelect.value = "0";
  els.sensorWidth.readOnly = true;
  els.sensorWidth.value = String(SENSOR_PRESETS[0].width);
  els.sensorHeight.value = String(SENSOR_PRESETS[0].height);
  els.focalLength.value = "50";
  els.fNumber.value = "2.8";
  els.focusDistance.value = "2000";
  els.resolution.value = String(DEFAULT_COC_RESOLUTION);
  els.errorBox.style.display = "none";
  calculate();
}

document.addEventListener("DOMContentLoaded", init);
