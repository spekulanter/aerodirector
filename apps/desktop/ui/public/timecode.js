import {
  parseRate,
  parseTimecode,
  framesToTimecode,
  framesToSeconds,
  framesToFlicks,
} from "./timecode-core.js";

(function () {
  "use strict";

  var rateSelect = document.getElementById("frame-rate");
  var tcInput = document.getElementById("tc-input");
  var tcError = document.getElementById("tc-error");
  var rFrames = document.getElementById("r-frames");
  var rSeconds = document.getElementById("r-seconds");
  var rFlicks = document.getElementById("r-flicks");
  var arithFrames = document.getElementById("arith-frames");
  var btnAdd = document.getElementById("btn-add");
  var btnSub = document.getElementById("btn-sub");
  var fromFrames = document.getElementById("from-frames");
  var btnConvert = document.getElementById("btn-convert");
  var fromFramesResult = document.getElementById("from-frames-result");

  function showError(msg) {
    tcError.textContent = msg;
    tcError.hidden = false;
  }

  function hideError() {
    tcError.hidden = true;
    tcError.textContent = "";
  }

  function formatNumber(n) {
    return n.toLocaleString("en-US");
  }

  function updateResults() {
    var rate = parseRate(rateSelect.value);
    if (!rate) return;

    var raw = tcInput.value.trim();
    if (!raw) {
      hideError();
      rFrames.textContent = "0";
      rSeconds.textContent = "0.000";
      rFlicks.textContent = "0";
      return;
    }

    var frames = parseTimecode(raw, rate.fps);
    if (frames === null) {
      showError("Invalid timecode. Use HH:MM:SS:FF");
      rFrames.textContent = "\u2014";
      rSeconds.textContent = "\u2014";
      rFlicks.textContent = "\u2014";
      return;
    }

    hideError();
    rFrames.textContent = formatNumber(frames);
    rSeconds.textContent = framesToSeconds(frames, rate).toFixed(3);
    rFlicks.textContent = formatNumber(framesToFlicks(frames, rate));
  }

  function doArithmetic(sign) {
    var rate = parseRate(rateSelect.value);
    if (!rate) return;

    var currentFrames = parseTimecode(tcInput.value.trim(), rate.fps);
    if (currentFrames === null) {
      showError("Enter a valid timecode first");
      return;
    }

    var delta = parseInt(arithFrames.value, 10);
    if (isNaN(delta) || delta < 0) {
      delta = 0;
    }

    var result = sign > 0 ? currentFrames + delta : Math.max(0, currentFrames - delta);
    tcInput.value = framesToTimecode(result, rate);
    updateResults();
  }

  function doConvert() {
    var rate = parseRate(rateSelect.value);
    if (!rate) return;

    var frames = parseInt(fromFrames.value, 10);
    if (isNaN(frames) || frames < 0) {
      frames = 0;
    }

    var tc = framesToTimecode(frames, rate);
    var secs = framesToSeconds(frames, rate).toFixed(3);
    fromFramesResult.textContent = tc + "  (" + secs + "s)";
    fromFramesResult.hidden = false;
  }

  tcInput.addEventListener("input", updateResults);
  rateSelect.addEventListener("change", updateResults);
  btnAdd.addEventListener("click", function () { doArithmetic(1); });
  btnSub.addEventListener("click", function () { doArithmetic(-1); });
  btnConvert.addEventListener("click", doConvert);

  tcInput.addEventListener("keydown", function (e) {
    if (e.key === "Enter") { e.preventDefault(); updateResults(); }
  });
  arithFrames.addEventListener("keydown", function (e) {
    if (e.key === "Enter") { e.preventDefault(); doArithmetic(1); }
  });
  fromFrames.addEventListener("keydown", function (e) {
    if (e.key === "Enter") { e.preventDefault(); doConvert(); }
  });

  updateResults();
})();
