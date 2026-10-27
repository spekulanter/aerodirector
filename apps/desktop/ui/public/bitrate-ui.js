// Bitrate Calculator UI — standalone utility window
import {
  parseDuration,
  formatDuration,
  parseFileSize,
  formatFileSize,
  parseBitrate,
  formatBitrate,
  calculateBitrate,
  calculateFileSize,
  calculateDuration,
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
      var fileSizeBytes = parseFileSize(values["input-filesize"] || "");
      var durationSec = parseDuration(values["input-duration"] || "");
      if (!fileSizeBytes) {
        error = "Invalid file size. Use format like '1.5 GB' or '500 MB'.";
      } else if (!durationSec) {
        error = "Invalid duration. Use format like '01:30:00' or '90:00'.";
      } else {
        var bps = calculateBitrate(fileSizeBytes, durationSec);
        if (bps !== null) {
          result = { label: "Bitrate", value: formatBitrate(bps) };
        }
      }
    } else if (mode === "filesize") {
      var bitrateBps = parseBitrate(values["input-bitrate"] || "");
      var durationSec = parseDuration(values["input-duration"] || "");
      if (!bitrateBps) {
        error = "Invalid bitrate. Use format like '10 Mbps' or '5000 kbps'.";
      } else if (!durationSec) {
        error = "Invalid duration. Use format like '01:30:00' or '90:00'.";
      } else {
        var bytes = calculateFileSize(bitrateBps, durationSec);
        if (bytes !== null) {
          result = { label: "File Size", value: formatFileSize(bytes) };
        }
      }
    } else if (mode === "duration") {
      var fileSizeBytes = parseFileSize(values["input-filesize"] || "");
      var bitrateBps = parseBitrate(values["input-bitrate"] || "");
      if (!fileSizeBytes) {
        error = "Invalid file size. Use format like '1.5 GB' or '500 MB'.";
      } else if (!bitrateBps) {
        error = "Invalid bitrate. Use format like '10 Mbps' or '5000 kbps'.";
      } else {
        var sec = calculateDuration(fileSizeBytes, bitrateBps);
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
