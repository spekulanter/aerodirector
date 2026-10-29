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
  var arithError = document.getElementById("arith-error");
  var btnAdd = document.getElementById("btn-add");
  var btnSub = document.getElementById("btn-sub");
  var fromFrames = document.getElementById("from-frames");
  var fromFramesError = document.getElementById("from-frames-error");
  var btnConvert = document.getElementById("btn-convert");
  var fromFramesResult = document.getElementById("from-frames-result");

  function showError(el, msg) {
    el.textContent = msg;
    el.hidden = false;
  }

  function hideError(el) {
    el.hidden = true;
    el.textContent = "";
  }

  function formatNumber(n) {
    return n.toLocaleString("en-US");
  }

  function parseFrameCount(value) {
    var trimmed = (value || "").trim();
    if (!trimmed) return null;
    if (!/^\d+$/.test(trimmed)) return null;
    var n = parseInt(trimmed, 10);
    if (!Number.isFinite(n) || n < 0) return null;
    return n;
  }

  function updateResults() {
    var rate = parseRate(rateSelect.value);
    if (!rate) return;

    var raw = tcInput.value.trim();
    if (!raw) {
      hideError(tcError);
      rFrames.textContent = "0";
      rSeconds.textContent = "0.000";
      rFlicks.textContent = "0";
      return;
    }

    var frames = parseTimecode(raw, rate.fps);
    if (frames === null) {
      showError(tcError, "Invalid timecode. Use HH:MM:SS:FF with digits only.");
      rFrames.textContent = "\u2014";
      rSeconds.textContent = "\u2014";
      rFlicks.textContent = "\u2014";
      return;
    }

    hideError(tcError);
    rFrames.textContent = formatNumber(frames);
    rSeconds.textContent = framesToSeconds(frames, rate).toFixed(3);
    rFlicks.textContent = formatNumber(framesToFlicks(frames, rate));
  }

  function doArithmetic(sign) {
    var rate = parseRate(rateSelect.value);
    if (!rate) return;

    hideError(arithError);

    var currentFrames = parseTimecode(tcInput.value.trim(), rate.fps);
    if (currentFrames === null) {
      showError(arithError, "Enter a valid timecode first.");
      return;
    }

    var delta = parseFrameCount(arithFrames.value);
    if (delta === null) {
      showError(arithError, "Enter a non-negative integer frame count.");
      return;
    }

    var result = sign > 0 ? currentFrames + delta : Math.max(0, currentFrames - delta);
    var tc = framesToTimecode(result, rate);
    if (tc === null) {
      showError(arithError, "Result is invalid.");
      return;
    }
    tcInput.value = tc;
    updateResults();
  }

  function doConvert() {
    var rate = parseRate(rateSelect.value);
    if (!rate) return;

    hideError(fromFramesError);
    fromFramesResult.hidden = true;

    var frames = parseFrameCount(fromFrames.value);
    if (frames === null) {
      showError(fromFramesError, "Enter a non-negative integer frame count.");
      return;
    }

    var tc = framesToTimecode(frames, rate);
    var secs = framesToSeconds(frames, rate);
    if (tc === null || secs === null) {
      showError(fromFramesError, "Conversion failed.");
      return;
    }
    fromFramesResult.textContent = tc + "  (" + secs.toFixed(3) + "s)";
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
