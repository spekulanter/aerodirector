// Bitrate Calculator UI — standalone utility window
import {
  formatDuration,
  formatFileSize,
  formatBitrate,
  calculateBitrate,
  calculateFileSize,
  calculateDuration,
  validateFileSizeInput,
  validateBitrateInput,
  validateDurationInput,
} from "./bitrate-calc.js";

var mode = "bitrate"; // "bitrate" | "filesize" | "duration"

var modeButtons = {
  bitrate: document.getElementById("mode-bitrate"),
  filesize: document.getElementById("mode-filesize"),
  duration: document.getElementById("mode-duration"),
};

var inputsContainer = document.getElementById("inputs-container");
var resultContainer = document.getElementById("result-container");

function setMode(newMode) {
  mode = newMode;
  Object.keys(modeButtons).forEach(function (key) {
    var btn = modeButtons[key];
    var isActive = key === newMode;
    btn.classList.toggle("active", isActive);
    btn.setAttribute("aria-pressed", isActive ? "true" : "false");
  });
  renderInputs();
  calculate();
}

function renderInputs() {
  var html = "";
  if (mode === "bitrate") {
    html =
      '<div class="input-group">' +
      '<label for="input-filesize">File Size</label>' +
      '<input id="input-filesize" type="text" placeholder="e.g., 1.5 GB" autocomplete="off">' +
      "</div>" +
      '<div class="input-group">' +
      '<label for="input-duration">Duration</label>' +
      '<input id="input-duration" type="text" placeholder="e.g., 01:30:00" autocomplete="off">' +
      "</div>";
  } else if (mode === "filesize") {
    html =
      '<div class="input-group">' +
      '<label for="input-bitrate">Bitrate</label>' +
      '<input id="input-bitrate" type="text" placeholder="e.g., 10 Mbps" autocomplete="off">' +
      "</div>" +
      '<div class="input-group">' +
      '<label for="input-duration">Duration</label>' +
      '<input id="input-duration" type="text" placeholder="e.g., 01:30:00" autocomplete="off">' +
      "</div>";
  } else if (mode === "duration") {
    html =
      '<div class="input-group">' +
      '<label for="input-filesize">File Size</label>' +
      '<input id="input-filesize" type="text" placeholder="e.g., 1.5 GB" autocomplete="off">' +
      "</div>" +
      '<div class="input-group">' +
      '<label for="input-bitrate">Bitrate</label>' +
      '<input id="input-bitrate" type="text" placeholder="e.g., 10 Mbps" autocomplete="off">' +
      "</div>";
  }
  inputsContainer.innerHTML = html;

  // Attach input listeners
  var inputs = inputsContainer.querySelectorAll("input");
  inputs.forEach(function (input) {
    input.addEventListener("input", calculate);
  });
}

function calculate() {
  var inputs = inputsContainer.querySelectorAll("input");
  var values = {};
  inputs.forEach(function (input) {
    values[input.id] = input.value;
  });

  var result = null;
  var error = null;

  try {
    if (mode === "bitrate") {
      var fileSizeResult = validateFileSizeInput(values["input-filesize"] || "");
      var durationResult = validateDurationInput(values["input-duration"] || "");
      if (fileSizeResult.error) {
        error = fileSizeResult.error;
      } else if (durationResult.error) {
        error = durationResult.error;
      } else {
        var bps = calculateBitrate(fileSizeResult.value, durationResult.value);
        if (bps !== null) {
          result = { label: "Bitrate", value: formatBitrate(bps) };
        }
      }
    } else if (mode === "filesize") {
      var bitrateResult = validateBitrateInput(values["input-bitrate"] || "");
      var durationResult = validateDurationInput(values["input-duration"] || "");
      if (bitrateResult.error) {
        error = bitrateResult.error;
      } else if (durationResult.error) {
        error = durationResult.error;
      } else {
        var bytes = calculateFileSize(bitrateResult.value, durationResult.value);
        if (bytes !== null) {
          result = { label: "File Size", value: formatFileSize(bytes) };
        }
      }
    } else if (mode === "duration") {
      var fileSizeResult = validateFileSizeInput(values["input-filesize"] || "");
      var bitrateResult = validateBitrateInput(values["input-bitrate"] || "");
      if (fileSizeResult.error) {
        error = fileSizeResult.error;
      } else if (bitrateResult.error) {
        error = bitrateResult.error;
      } else {
        var sec = calculateDuration(fileSizeResult.value, bitrateResult.value);
        if (sec !== null) {
          result = { label: "Duration", value: formatDuration(sec) };
        }
      }
    }
  } catch (e) {
    error = "Calculation error. Please check your inputs.";
  }

  if (error) {
    resultContainer.innerHTML = '<div class="error">' + error + "</div>";
  } else if (result) {
    resultContainer.innerHTML =
      '<div class="result">' +
      '<div class="result-label">' + result.label + "</div>" +
      '<div class="result-value">' + result.value + "</div>" +
      "</div>";
  } else {
    resultContainer.innerHTML = "";
  }
}

// Mode button listeners
Object.keys(modeButtons).forEach(function (key) {
  modeButtons[key].addEventListener("click", function () {
    setMode(key);
  });
});

// Initial render
renderInputs();
