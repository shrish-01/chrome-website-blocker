(function () {
  "use strict";

  var REFRESH_INTERVAL_MS = 1000;
  var refreshTimer = null;

  var quickAddContainer = document.getElementById("quickAddList");
  var customHostnameInput = document.getElementById("customHostname");
  var customAddBtn = document.getElementById("customAddBtn");
  var customAddError = document.getElementById("customAddError");
  var blockedListEl = document.getElementById("blockedList");
  var emptyStateEl = document.getElementById("emptyState");

  var settingsForm = document.getElementById("settingsForm");
  var defaultLockMinutesInput = document.getElementById(
    "defaultLockMinutesInput"
  );
  var settingsSaveBtn = document.getElementById("settingsSaveBtn");
  var settingsMinHint = document.getElementById("settingsMinHint");
  var settingsError = document.getElementById("settingsError");
  var settingsSuccess = document.getElementById("settingsSuccess");

  var Common = window.FocusLockCommon || {};
  var FALLBACK_MIN_LOCK_MINUTES = Common.MIN_LOCK_MINUTES || 15;
  var SITE_LIST = Common.PREBUILT_SITES || [];

  defaultLockMinutesInput.min = String(FALLBACK_MIN_LOCK_MINUTES);
  settingsMinHint.textContent =
    "Minimum allowed: " + FALLBACK_MIN_LOCK_MINUTES + " minutes.";

  function sanitizeHostname(raw) {
    if (typeof Common.normalizeHostname === "function") {
      return Common.normalizeHostname(raw);
    }
    if (!raw) return "";
    var h = raw.trim().toLowerCase();
    h = h.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
    h = h.split("/")[0];
    h = h.split("?")[0];
    h = h.split("#")[0];
    h = h.replace(/:\d+$/, "");
    return h;
  }

  function isValidHostname(h) {
    return /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(
      h
    );
  }

  function formatDuration(ms) {
    if (typeof Common.formatDuration === "function") {
      return Common.formatDuration(ms);
    }
    if (ms <= 0) return "0:00";
    var totalSeconds = Math.ceil(ms / 1000);
    var hours = Math.floor(totalSeconds / 3600);
    var minutes = Math.floor((totalSeconds % 3600) / 60);
    var seconds = totalSeconds % 60;
    var pad = function (n) {
      return String(n).padStart(2, "0");
    };
    if (hours > 0) {
      return hours + ":" + pad(minutes) + ":" + pad(seconds);
    }
    return minutes + ":" + pad(seconds);
  }

  function getState() {
    return new Promise(function (resolve) {
      chrome.storage.local.get(["blockedSites", "settings"], function (
        result
      ) {
        resolve({
          blockedSites: result.blockedSites || {},
          settings:
            result.settings || {
              minLockMinutes: FALLBACK_MIN_LOCK_MINUTES,
              defaultLockMinutes: FALLBACK_MIN_LOCK_MINUTES,
            },
        });
      });
    });
  }

  // Normalize the background's response shape: accept either {ok:...} or
  // {success:...} so this UI keeps working regardless of which key the
  // service worker implementation uses.
  function normalizeResponse(response) {
    if (!response) {
      return { ok: false, error: "No response from background" };
    }
    var ok =
      typeof response.ok === "boolean" ? response.ok : !!response.success;
    return {
      ok: ok,
      error: response.error,
      hostname: response.hostname,
      lockedUntil: response.lockedUntil,
      remainingMs: response.remainingMs,
      settings: response.settings,
    };
  }

  function addSite(hostname, minutes) {
    return new Promise(function (resolve) {
      chrome.runtime.sendMessage(
        { action: "addSite", hostname: hostname, minutes: minutes },
        function (response) {
          resolve(normalizeResponse(response));
        }
      );
    });
  }

  function removeSite(hostname) {
    return new Promise(function (resolve) {
      chrome.runtime.sendMessage(
        { action: "removeSite", hostname: hostname },
        function (response) {
          resolve(normalizeResponse(response));
        }
      );
    });
  }

  function updateSettings(defaultLockMinutes) {
    return new Promise(function (resolve) {
      chrome.runtime.sendMessage(
        { action: "updateSettings", defaultLockMinutes: defaultLockMinutes },
        function (response) {
          resolve(normalizeResponse(response));
        }
      );
    });
  }

  function renderQuickAdd(blockedSites) {
    quickAddContainer.innerHTML = "";
    SITE_LIST.forEach(function (site) {
      var total = site.hostnames.length;
      var blockedCount = site.hostnames.filter(function (h) {
        return !!blockedSites[h];
      }).length;

      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "quick-add-btn";

      if (blockedCount === total) {
        btn.classList.add("is-blocked");
        btn.disabled = true;
        var soonestUnlock = Math.min.apply(
          Math,
          site.hostnames.map(function (h) {
            return blockedSites[h].lockedUntil;
          })
        );
        var remaining = soonestUnlock - Date.now();
        btn.textContent =
          site.label +
          " — Blocked" +
          (remaining > 0 ? " (" + formatDuration(remaining) + ")" : "");
        btn.title =
          remaining > 0
            ? "Locked for " + formatDuration(remaining)
            : "Blocked";
      } else {
        btn.textContent =
          blockedCount > 0
            ? site.label + " — Block remaining"
            : "Block " + site.label;
        btn.addEventListener("click", function () {
          handleQuickAdd(site, blockedSites);
        });
      }

      quickAddContainer.appendChild(btn);
    });
  }

  function handleQuickAdd(site, blockedSites) {
    getState().then(function (state) {
      var minutes = state.settings.defaultLockMinutes || FALLBACK_MIN_LOCK_MINUTES;
      var toAdd = site.hostnames.filter(function (h) {
        return !blockedSites[h];
      });
      var chain = Promise.resolve();
      toAdd.forEach(function (hostname) {
        chain = chain.then(function () {
          return addSite(hostname, minutes);
        });
      });
      chain.then(refresh);
    });
  }

  function handleCustomAdd() {
    customAddError.textContent = "";
    var hostname = sanitizeHostname(customHostnameInput.value);
    if (!isValidHostname(hostname)) {
      customAddError.textContent = "Enter a valid hostname (e.g. example.com)";
      return;
    }
    customAddBtn.disabled = true;
    getState()
      .then(function (state) {
        var minutes =
          state.settings.defaultLockMinutes || FALLBACK_MIN_LOCK_MINUTES;
        return addSite(hostname, minutes);
      })
      .then(function (res) {
        customAddBtn.disabled = false;
        if (!res.ok) {
          customAddError.textContent = res.error || "Could not add site";
          return;
        }
        customHostnameInput.value = "";
        return refresh();
      })
      .catch(function () {
        customAddBtn.disabled = false;
        customAddError.textContent = "Could not add site";
      });
  }

  function renderBlockedList(blockedSites) {
    var entries = Object.keys(blockedSites)
      .map(function (hostname) {
        return [hostname, blockedSites[hostname]];
      })
      .sort(function (a, b) {
        return a[1].addedAt - b[1].addedAt;
      });

    blockedListEl.innerHTML = "";

    if (entries.length === 0) {
      emptyStateEl.style.display = "block";
      return;
    }
    emptyStateEl.style.display = "none";

    var now = Date.now();

    entries.forEach(function (entry) {
      var hostname = entry[0];
      var data = entry[1];
      var remaining = data.lockedUntil - now;

      var li = document.createElement("li");
      li.className = "blocked-item";

      var info = document.createElement("div");
      info.className = "blocked-info";

      var nameEl = document.createElement("span");
      nameEl.className = "blocked-hostname";
      nameEl.textContent = hostname;

      var timerEl = document.createElement("span");
      timerEl.className = "blocked-timer";
      timerEl.textContent =
        remaining > 0 ? "Locked " + formatDuration(remaining) : "Unlocked";

      info.appendChild(nameEl);
      info.appendChild(timerEl);

      var removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "remove-btn";
      removeBtn.textContent = "Remove";
      removeBtn.disabled = remaining > 0;
      removeBtn.title =
        remaining > 0
          ? "Locked for " + formatDuration(remaining)
          : "Remove this site";

      removeBtn.addEventListener("click", function () {
        removeBtn.disabled = true;
        removeSite(hostname).then(function (res) {
          if (!res.ok) {
            removeBtn.disabled = false;
            removeBtn.title = res.error || "Still locked";
          } else {
            refresh();
          }
        });
      });

      li.appendChild(info);
      li.appendChild(removeBtn);
      blockedListEl.appendChild(li);
    });
  }

  function renderSettings(settings) {
    if (document.activeElement !== defaultLockMinutesInput) {
      defaultLockMinutesInput.value = String(
        settings.defaultLockMinutes || FALLBACK_MIN_LOCK_MINUTES
      );
    }
  }

  function handleSettingsSubmit(e) {
    e.preventDefault();
    settingsError.textContent = "";
    settingsSuccess.textContent = "";

    var raw = defaultLockMinutesInput.value;
    var value = Math.floor(Number(raw));

    if (!Number.isFinite(value) || raw === "") {
      settingsError.textContent = "Enter a whole number of minutes.";
      return;
    }

    if (value < FALLBACK_MIN_LOCK_MINUTES) {
      settingsError.textContent =
        "Default lock duration cannot be below " +
        FALLBACK_MIN_LOCK_MINUTES +
        " minutes.";
      defaultLockMinutesInput.value = String(FALLBACK_MIN_LOCK_MINUTES);
      return;
    }

    settingsSaveBtn.disabled = true;

    updateSettings(value).then(function (res) {
      settingsSaveBtn.disabled = false;
      if (!res.ok) {
        settingsError.textContent = res.error || "Could not save settings.";
        return;
      }
      settingsSuccess.textContent = "Saved.";
      setTimeout(function () {
        settingsSuccess.textContent = "";
      }, 2000);
    });
  }

  function refresh() {
    return getState().then(function (state) {
      renderQuickAdd(state.blockedSites);
      renderBlockedList(state.blockedSites);
      renderSettings(state.settings);
    });
  }

  function init() {
    customAddBtn.addEventListener("click", handleCustomAdd);
    customHostnameInput.addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        handleCustomAdd();
      }
    });

    settingsForm.addEventListener("submit", handleSettingsSubmit);

    chrome.storage.onChanged.addListener(function (changes, area) {
      if (area === "local" && (changes.blockedSites || changes.settings)) {
        refresh();
      }
    });

    refresh();
    refreshTimer = setInterval(refresh, REFRESH_INTERVAL_MS);
  }

  window.addEventListener("unload", function () {
    if (refreshTimer) clearInterval(refreshTimer);
  });

  document.addEventListener("DOMContentLoaded", init);
})();
