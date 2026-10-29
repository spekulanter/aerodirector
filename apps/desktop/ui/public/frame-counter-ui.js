// Frame Counter UI — standalone utility window
import {
  formatDuration,
  formatFrameRate,
  formatFrameCount,
  formatTimecode,
  calculateFrames,
  calculateDuration,
  calculateFrameRate,
  matchCommonFrameRate,
  validateDurationInput,
  validateFrameRateInput,
  validateFrameCountInput,
  COMMON_FRAME_RATES,
} from "./frame-counter-calc.js";

var mode = "frames"; // "frames" | "duration" | "fps"

var modeButtons = {
  frames: document.getElementById("mode-frames"),
  duration: document.getElementById("mode-duration"),
  fps: document.getElementById("mode-fps"),
};

var fpsPresetsContainer = document.getElementById("fps-presets");
var inputsContainer = document.getElementById("inputs-container");
var resultContainer = document.getElementById("result-container");

var currentFps = null;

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

function renderFpsPresets() {
  var html = "";
  for (var i = 0; i < COMMON_FRAME_RATES.length; i++) {
    var entry = COMMON_FRAME_RATES[i];
    var activeClass = currentFps !== null && Math.abs(entry.fps - currentFps) < 0.001 ? " active" : "";
    html += '<button data-fps="' + entry.fps + '" class="' + activeClass + '">' + entry.label + " fps</button>";
  }
  fpsPresetsContainer.innerHTML = html;

  var buttons = fpsPresetsContainer.querySelectorAll("button");
  buttons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      var fps = parseFloat(btn.getAttribute("data-fps"));
      currentFps = fps;
      renderFpsPresets();
      var fpsInput = inputsContainer.querySelector("#input-fps");
      if (fpsInput) {
        fpsInput.value = formatFrameRate(fps);
      }
      calculate();
    });
  });
}

function renderInputs() {
  var html = "";
  if (mode === "frames") {
    html =
      '<div class="input-group">' +
      '<label for="input-duration">Duration</label>' +
      '<input id="input-duration" type="text" placeholder="e.g., 01:30:00" autocomplete="off">' +
      "</div>" +
      '<div class="input-group">' +
      '<label for="input-fps">Frame Rate</label>' +
      '<input id="input-fps" type="text" placeholder="e.g., 29.97" autocomplete="off">' +
      "</div>";
  } else if (mode === "duration") {
    html =
      '<div class="input-group">' +
      '<label for="input-frames">Frame Count</label>' +
      '<input id="input-frames" type="text" placeholder="e.g., 129600" autocomplete="off">' +
      "</div>" +
      '<div class="input-group">' +
      '<label for="input-fps">Frame Rate</label>' +
      '<input id="input-fps" type="text" placeholder="e.g., 29.97" autocomplete="off">' +
      "</div>";
  } else if (mode === "fps") {
    html =
      '<div class="input-group">' +
      '<label for="input-frames">Frame Count</label>' +
      '<input id="input-frames" type="text" placeholder="e.g., 129600" autocomplete="off">' +
      "</div>" +
      '<div class="input-group">' +
      '<label for="input-duration">Duration</label>' +
      '<input id="input-duration" type="text" placeholder="e.g., 01:30:00" autocomplete="off">' +
      "</div>";
  }
  inputsContainer.innerHTML = html;

  var inputs = inputsContainer.querySelectorAll("input");
  inputs.forEach(function (input) {
    input.addEventListener("input", function () {
      if (input.id === "input-fps") {
        currentFps = null;
        renderFpsPresets();
      }
      calculate();
    });
  });
}

function calculate() {
  var inputs = inputsContainer.querySelectorAll("input");
  var values = {};
  inputs.forEach(function (input) {
    values[input.id] = input.value;
  });

  var result = null;
  var secondary = null;
  var matchInfo = null;
  var error = null;

  try {
    if (mode === "frames") {
      var durationResult = validateDurationInput(values["input-duration"] || "");
      var fpsResult = validateFrameRateInput(values["input-fps"] || "");
      if (durationResult.error) {
        error = durationResult.error;
      } else if (fpsResult.error) {
        error = fpsResult.error;
      } else {
        var frames = calculateFrames(durationResult.value, fpsResult.value);
        if (frames !== null) {
          result = { label: "Total Frames", value: formatFrameCount(frames) };
          secondary = formatTimecode(durationResult.value, fpsResult.value);
        }
      }
    } else if (mode === "duration") {
      var framesResult = validateFrameCountInput(values["input-frames"] || "");
      var fpsResult2 = validateFrameRateInput(values["input-fps"] || "");
      if (framesResult.error) {
        error = framesResult.error;
      } else if (fpsResult2.error) {
        error = fpsResult2.error;
      } else {
        var sec = calculateDuration(framesResult.value, fpsResult2.value);
        if (sec !== null) {
          result = { label: "Duration", value: formatDuration(sec) };
          secondary = formatTimecode(sec, fpsResult2.value);
        }
      }
    } else if (mode === "fps") {
      var framesResult2 = validateFrameCountInput(values["input-frames"] || "");
      var durationResult2 = validateDurationInput(values["input-duration"] || "");
      if (framesResult2.error) {
        error = framesResult2.error;
      } else if (durationResult2.error) {
        error = durationResult2.error;
      } else {
        var fps = calculateFrameRate(framesResult2.value, durationResult2.value);
        if (fps !== null) {
          result = { label: "Frame Rate", value: formatFrameRate(fps) + " fps" };
          var matched = matchCommonFrameRate(fps);
          if (matched) {
            matchInfo = matched.label + " fps";
            if (matched.delta > 0.001) {
              matchInfo += " (Δ " + formatFrameRate(matched.delta) + ")";
            }
          }
        }
      }
    }
  } catch (e) {
    error = "Calculation error. Please check your inputs.";
  }

  if (error) {
    resultContainer.innerHTML = '<div class="error">' + error + "</div>";
  } else if (result) {
    var html = '<div class="result">' +
      '<div class="result-label">' + result.label + "</div>" +
      '<div class="result-value">' + result.value + "</div>";
    if (secondary) {
      html += '<div class="result-secondary">Timecode: ' + secondary + "</div>";
    }
    if (matchInfo) {
      html += '<div class="result-match">Closest standard: ' + matchInfo + "</div>";
    }
    html += "</div>";
    resultContainer.innerHTML = html;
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
renderFpsPresets();
renderInputs();
