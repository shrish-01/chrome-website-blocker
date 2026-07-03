// blocked.js
// Renders the blocked page: which site, a live countdown to the "until"
// query param, and a short focus-encouraging message. There is no control
// on this page that can bypass or shorten the block.

(function () {
  "use strict";

  var params = new URLSearchParams(window.location.search);
  var site = params.get("site") || "this site";
  var until = Number(params.get("until"));

  var siteNameEl = document.getElementById("site-name");
  var countdownEl = document.getElementById("countdown");
  var countdownLabelEl = document.getElementById("countdown-label");
  var progressFillEl = document.getElementById("progress-fill");
  var messageEl = document.getElementById("message");

  siteNameEl.textContent = site;
  document.title = "Blocked: " + site;

  var formatDuration =
    (window.FocusLockCommon && window.FocusLockCommon.formatDuration) ||
    function (ms) {
      var totalSeconds = Math.max(0, Math.floor(ms / 1000));
      var m = Math.floor(totalSeconds / 60);
      var s = totalSeconds % 60;
      return m + ":" + (s < 10 ? "0" + s : s);
    };

  var hasValidUntil = isFinite(until) && until > 0;
  var viewStart = Date.now();
  // Best-effort "session" reference window for the progress bar: since this
  // page only receives the lock's end time (not its start), the fill
  // represents progress across the time this tab has been open on the
  // block, easing from a small baseline toward full as the unlock nears.
  var sessionWindowMs = hasValidUntil ? Math.max(until - viewStart, 1000) : 0;

  function render() {
    if (!hasValidUntil) {
      countdownEl.textContent = "Locked";
      countdownLabelEl.textContent = "This site is blocked";
      progressFillEl.style.width = "0%";
      return;
    }

    var now = Date.now();
    var remaining = until - now;

    if (remaining <= 0) {
      countdownEl.textContent = "0:00";
      countdownEl.classList.add("done");
      countdownLabelEl.textContent = "Lock expired";
      progressFillEl.style.width = "100%";
      messageEl.innerHTML =
        "The lock on <strong>" + escapeHtml(site) + "</strong> has expired. " +
        "You can now remove it from the Focus Lock options page if you still want to.";
      return;
    }

    countdownEl.textContent = formatDuration(remaining);
    countdownLabelEl.textContent = "Time remaining";

    var elapsed = sessionWindowMs - remaining;
    var pct = sessionWindowMs > 0 ? Math.min(100, Math.max(0, (elapsed / sessionWindowMs) * 100)) : 0;
    progressFillEl.style.width = pct + "%";
  }

  function escapeHtml(value) {
    var div = document.createElement("div");
    div.textContent = value;
    return div.innerHTML;
  }

  render();
  setInterval(render, 1000);
})();
