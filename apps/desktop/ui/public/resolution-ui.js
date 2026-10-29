// Resolution Calculator UI — standalone utility window
import {
  formatResolution,
  formatAspectRatio,
  formatPixelCount,
  formatMegapixels,
  scaleByWidth,
  scaleByHeight,
  scaleByPercent,
  reduceRatio,
  classifyResolution,
  megapixels,
  pixelCount,
  validateResolutionInput,
  validateAspectRatioInput,
  validatePositiveInt,
  validatePositiveNumber,
  COMMON_RESOLUTIONS,
} from "./resolution-calc.js";

var mode = "scale"; // "scale" | "ratio" | "info"

var modeButtons = {
  scale: document.getElementById("mode-scale"),
  ratio: document.getElementById("mode-ratio"),
  info: document.getElementById("mode-info"),
};

var inputsContainer = document.getElementById("inputs-container");
var resultContainer = document.getElementById("result-container");
var presetsContainer = document.getElementById("presets-container");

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
  if (mode === "scale") {
    html =
      '<div class="input-group">' +
      '<label for="input-resolution">Source Resolution</label>' +
      '<input id="input-resolution" type="text" placeholder="e.g., 1920x1080" autocomplete="off">' +
      "</div>" +
      '<div class="input-group">' +
      '<label for="input-target-width">Target Width</label>' +
      '<input id="input-target-width" type="text" placeholder="e.g., 1280" autocomplete="off">' +
      "</div>" +
      '<div class="input-group">' +
      '<label for="input-target-height">Target Height</label>' +
      '<input id="input-target-height" type="text" placeholder="e.g., 720" autocomplete="off">' +
      "</div>" +
      '<div class="input-group">' +
      '<label for="input-percent">Scale Percentage</label>' +
      '<input id="input-percent" type="text" placeholder="e.g., 50" autocomplete="off">' +
      "</div>";
  } else if (mode === "ratio") {
    html =
      '<div class="input-group">' +
      '<label for="input-resolution">Resolution</label>' +
      '<input id="input-resolution" type="text" placeholder="e.g., 1920x1080" autocomplete="off">' +
      "</div>" +
      '<div class="input-group">' +
      '<label for="input-aspect-ratio">OR Aspect Ratio</label>' +
      '<input id="input-aspect-ratio" type="text" placeholder="e.g., 16:9" autocomplete="off">' +
      "</div>" +
      '<div class="input-group">' +
      '<label>Known Dimension</label>' +
      '<div class="dim-toggle">' +
      '<button id="dim-width" class="active" aria-pressed="true">Width</button>' +
      '<button id="dim-height" aria-pressed="false">Height</button>' +
      "</div>" +
      '<input id="input-known-dimension" type="text" placeholder="e.g., 1920" autocomplete="off">' +
      "</div>";
  } else if (mode === "info") {
    html =
      '<div class="input-group">' +
      '<label for="input-resolution">Resolution</label>' +
      '<input id="input-resolution" type="text" placeholder="e.g., 1920x1080" autocomplete="off">' +
      "</div>";
  }
  inputsContainer.innerHTML = html;

  // Attach input listeners
  var inputs = inputsContainer.querySelectorAll("input");
  inputs.forEach(function (input) {
    input.addEventListener("input", calculate);
  });

  // Attach dimension toggle listeners (ratio mode)
  var dimWidthBtn = document.getElementById("dim-width");
  var dimHeightBtn = document.getElementById("dim-height");
  if (dimWidthBtn && dimHeightBtn) {
    dimWidthBtn.addEventListener("click", function () {
      dimWidthBtn.classList.add("active");
      dimWidthBtn.setAttribute("aria-pressed", "true");
      dimHeightBtn.classList.remove("active");
      dimHeightBtn.setAttribute("aria-pressed", "false");
      var dimInput = document.getElementById("input-known-dimension");
      if (dimInput) dimInput.placeholder = "e.g., 1920";
      calculate();
    });
    dimHeightBtn.addEventListener("click", function () {
      dimHeightBtn.classList.add("active");
      dimHeightBtn.setAttribute("aria-pressed", "true");
      dimWidthBtn.classList.remove("active");
      dimWidthBtn.setAttribute("aria-pressed", "false");
      var dimInput = document.getElementById("input-known-dimension");
      if (dimInput) dimInput.placeholder = "e.g., 1080";
      calculate();
    });
  }
}

function renderPresets() {
  var html = '<div class="presets-title">Common Resolutions</div>';
  html += '<div class="preset-buttons">';
  COMMON_RESOLUTIONS.forEach(function (r) {
    html +=
      '<button class="preset-btn" data-w="' + r.w + '" data-h="' + r.h + '">' +
      r.label + " (" + r.w + "\u00d7" + r.h + ")" +
      "</button>";
  });
  html += "</div>";
  presetsContainer.innerHTML = html;

  // Attach preset click listeners
  var buttons = presetsContainer.querySelectorAll(".preset-btn");
  buttons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      var w = btn.getAttribute("data-w");
      var h = btn.getAttribute("data-h");
      var resInput = document.getElementById("input-resolution");
      if (resInput) {
        resInput.value = w + "x" + h;
        calculate();
      }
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
  var error = null;

  try {
    if (mode === "scale") {
      var resResult = validateResolutionInput(values["input-resolution"] || "");
      if (resResult.error) {
        error = resResult.error;
      } else {
        var srcW = resResult.value.w;
        var srcH = resResult.value.h;
        var targetW = values["input-target-width"] ? values["input-target-width"].trim() : "";
        var targetH = values["input-target-height"] ? values["input-target-height"].trim() : "";
        var percent = values["input-percent"] ? values["input-percent"].trim() : "";

        if (targetW) {
          var wResult = validatePositiveInt(targetW);
          if (wResult.error) {
            error = wResult.error;
          } else {
            var newH = scaleByWidth(srcW, srcH, wResult.value);
            if (newH !== null) {
              var roundedH = Math.round(newH);
              var mp = megapixels(wResult.value, roundedH);
              var px = pixelCount(wResult.value, roundedH);
              var classification = classifyResolution(wResult.value, roundedH);
              result = {
                label: "Scaled Resolution",
                value: formatResolution(wResult.value, roundedH),
                details: [
                  "Aspect ratio: " + formatAspectRatio.apply(null, (function () { var r = reduceRatio(srcW, srcH); return [r.w, r.h]; })()),
                  "Pixels: " + formatPixelCount(px),
                  mp !== null ? formatMegapixels(mp) : null,
                  classification ? "Class: " + classification : null,
                ].filter(Boolean).join(" · "),
              };
            }
          }
        } else if (targetH) {
          var hResult = validatePositiveInt(targetH);
          if (hResult.error) {
            error = hResult.error;
          } else {
            var newW = scaleByHeight(srcW, srcH, hResult.value);
            if (newW !== null) {
              var roundedW = Math.round(newW);
              var mp = megapixels(roundedW, hResult.value);
              var px = pixelCount(roundedW, hResult.value);
              var classification = classifyResolution(roundedW, hResult.value);
              result = {
                label: "Scaled Resolution",
                value: formatResolution(roundedW, hResult.value),
                details: [
                  "Aspect ratio: " + formatAspectRatio.apply(null, (function () { var r = reduceRatio(srcW, srcH); return [r.w, r.h]; })()),
                  "Pixels: " + formatPixelCount(px),
                  mp !== null ? formatMegapixels(mp) : null,
                  classification ? "Class: " + classification : null,
                ].filter(Boolean).join(" · "),
              };
            }
          }
        } else if (percent) {
          var pResult = validatePositiveNumber(percent);
          if (pResult.error) {
            error = pResult.error;
          } else {
            var scaled = scaleByPercent(srcW, srcH, pResult.value);
            if (scaled !== null) {
              var mp = megapixels(scaled.w, scaled.h);
              var px = pixelCount(scaled.w, scaled.h);
              var classification = classifyResolution(scaled.w, scaled.h);
              result = {
                label: "Scaled Resolution (" + pResult.value + "%)",
                value: formatResolution(scaled.w, scaled.h),
                details: [
                  "Aspect ratio: " + formatAspectRatio.apply(null, (function () { var r = reduceRatio(srcW, srcH); return [r.w, r.h]; })()),
                  "Pixels: " + formatPixelCount(px),
                  mp !== null ? formatMegapixels(mp) : null,
                  classification ? "Class: " + classification : null,
                ].filter(Boolean).join(" · "),
              };
            }
          }
        }
      }
    } else if (mode === "ratio") {
      var resStr = values["input-resolution"] ? values["input-resolution"].trim() : "";
      var ratioStr = values["input-aspect-ratio"] ? values["input-aspect-ratio"].trim() : "";
      var knownDim = values["input-known-dimension"] ? values["input-known-dimension"].trim() : "";

      var ratio = null;
      if (resStr) {
        var resResult = validateResolutionInput(resStr);
        if (resResult.error) {
          error = resResult.error;
        } else {
          var r = reduceRatio(resResult.value.w, resResult.value.h);
          ratio = r;
        }
      } else if (ratioStr) {
        var ratioResult = validateAspectRatioInput(ratioStr);
        if (ratioResult.error) {
          error = ratioResult.error;
        } else {
          ratio = ratioResult.value;
        }
      }

      if (ratio && !error) {
        if (knownDim) {
          var dimResult = validatePositiveInt(knownDim);
          if (dimResult.error) {
            error = dimResult.error;
          } else {
            var dimWidthBtn = document.getElementById("dim-width");
            var isWidth = dimWidthBtn && dimWidthBtn.classList.contains("active");
            var calcW, calcH, detailsText;
            if (isWidth) {
              calcW = dimResult.value;
              calcH = Math.round((dimResult.value * ratio.h) / ratio.w);
              detailsText = "Width " + calcW + " \u2192 height " + calcH + " at " + formatAspectRatio(ratio.w, ratio.h);
            } else {
              calcH = dimResult.value;
              calcW = Math.round((dimResult.value * ratio.w) / ratio.h);
              detailsText = "Height " + calcH + " \u2192 width " + calcW + " at " + formatAspectRatio(ratio.w, ratio.h);
            }
            result = {
              label: "Resolution for " + formatAspectRatio(ratio.w, ratio.h) + " aspect ratio",
              value: formatResolution(calcW, calcH),
              details: detailsText,
            };
          }
        } else {
          result = {
            label: "Aspect Ratio",
            value: formatAspectRatio(ratio.w, ratio.h),
            details: "Decimal: " + (ratio.w / ratio.h).toFixed(3),
          };
        }
      }
    } else if (mode === "info") {
      var resResult = validateResolutionInput(values["input-resolution"] || "");
      if (resResult.error) {
        error = resResult.error;
      } else {
        var w = resResult.value.w;
        var h = resResult.value.h;
        var r = reduceRatio(w, h);
        var px = pixelCount(w, h);
        var mp = megapixels(w, h);
        var classification = classifyResolution(w, h);
        result = {
          label: "Resolution Info",
          value: formatResolution(w, h),
          details: [
            "Aspect ratio: " + formatAspectRatio(r.w, r.h),
            "Pixels: " + formatPixelCount(px),
            mp !== null ? formatMegapixels(mp) : null,
            classification ? "Standard: " + classification : null,
          ].filter(Boolean).join(" · "),
        };
      }
    }
  } catch (e) {
    error = "Calculation error. Please check your inputs.";
  }

  if (error) {
    resultContainer.innerHTML = '<div class="error">' + error + "</div>";
  } else if (result) {
    var detailsHtml = result.details ? '<div class="result-details">' + result.details + "</div>" : "";
    resultContainer.innerHTML =
      '<div class="result">' +
      '<div class="result-label">' + result.label + "</div>" +
      '<div class="result-value">' + result.value + "</div>" +
      detailsHtml +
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
renderPresets();
