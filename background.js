// background.js
// MV3 service worker for Focus Lock.
//
// Responsibilities:
//   1. Source of truth for lock enforcement: any storage write that would
//      remove or shorten a still-locked blockedSites entry is reverted.
//   2. Keep chrome.declarativeNetRequest dynamic rules in sync with
//      blockedSites so blocked hostnames redirect to blocked.html, even
//      while this service worker is asleep.
//   3. Expose a small message API (addSite / removeSite) so the UI never
//      writes to chrome.storage directly — all validation lives here.

importScripts("common.js");

var PREBUILT_SITES = self.FocusLockCommon.PREBUILT_SITES;
var MIN_LOCK_MINUTES = self.FocusLockCommon.MIN_LOCK_MINUTES;
var DEFAULT_SETTINGS = self.FocusLockCommon.DEFAULT_SETTINGS;
var computeLockedUntil = self.FocusLockCommon.computeLockedUntil;
var normalizeHostname = self.FocusLockCommon.normalizeHostname;

/**
 * Rebuild all declarativeNetRequest dynamic rules from the current
 * blockedSites storage value. Every entry present in blockedSites is
 * treated as actively blocked (per the schema contract, presence of a key
 * means "this site is actively blocked").
 */
async function rebuildRules() {
  var data = await chrome.storage.local.get("blockedSites");
  var blockedSites = data.blockedSites || {};

  var hostnames = Object.keys(blockedSites).filter(function (hostname) {
    var entry = blockedSites[hostname];
    return entry && entry.enabled !== false;
  });

  var existingRules = await chrome.declarativeNetRequest.getDynamicRules();
  var removeRuleIds = existingRules.map(function (rule) {
    return rule.id;
  });

  var addRules = hostnames.map(function (hostname, index) {
    var entry = blockedSites[hostname];
    var redirectUrl =
      chrome.runtime.getURL("blocked.html") +
      "?site=" + encodeURIComponent(hostname) +
      "&until=" + encodeURIComponent(entry.lockedUntil);

    return {
      id: index + 1,
      priority: 1,
      action: {
        type: "redirect",
        redirect: { url: redirectUrl }
      },
      condition: {
        requestDomains: [hostname],
        resourceTypes: ["main_frame"]
      }
    };
  });

  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: removeRuleIds,
    addRules: addRules
  });
}

/**
 * Enforce the lock invariant whenever blockedSites changes in storage.
 * If a previously-present entry was removed, or its lockedUntil was
 * decreased, while the entry was still locked (Date.now() < old
 * lockedUntil), the change is reverted by writing the old entry back.
 *
 * @param {Object|undefined} oldValue - previous blockedSites object.
 * @param {Object|undefined} newValue - new blockedSites object.
 */
async function handleBlockedSitesChange(oldValue, newValue) {
  var oldSites = oldValue || {};
  var newSites = Object.assign({}, newValue || {});
  var now = Date.now();
  var reverted = false;

  Object.keys(oldSites).forEach(function (hostname) {
    var oldEntry = oldSites[hostname];
    if (!oldEntry || typeof oldEntry.lockedUntil !== "number") return;

    var stillLocked = now < oldEntry.lockedUntil;
    var newEntry = newSites[hostname];

    if (!newEntry) {
      // Entry was removed while still locked -> restore it.
      if (stillLocked) {
        newSites[hostname] = oldEntry;
        reverted = true;
      }
    } else if (
      typeof newEntry.lockedUntil === "number" &&
      newEntry.lockedUntil < oldEntry.lockedUntil &&
      stillLocked
    ) {
      // Lock window was shortened while still locked -> restore the
      // original (longer) lockedUntil, keeping any other field changes.
      newSites[hostname] = Object.assign({}, newEntry, {
        lockedUntil: oldEntry.lockedUntil
      });
      reverted = true;
    }
  });

  if (reverted) {
    // Writing here triggers another storage.onChanged event with the
    // corrected value; that follow-up call will find nothing left to
    // revert and will fall through to rebuildRules() below.
    await chrome.storage.local.set({ blockedSites: newSites });
    return;
  }

  await rebuildRules();
}

chrome.storage.onChanged.addListener(function (changes, areaName) {
  if (areaName !== "local") return;
  if (!changes.blockedSites) return;

  handleBlockedSitesChange(
    changes.blockedSites.oldValue,
    changes.blockedSites.newValue
  ).catch(function (err) {
    console.error("Focus Lock: failed to handle blockedSites change", err);
  });
});

async function initializeStorage() {
  var data = await chrome.storage.local.get(["blockedSites", "settings"]);
  var updates = {};

  if (!data.blockedSites || typeof data.blockedSites !== "object") {
    updates.blockedSites = {};
  }
  if (!data.settings || typeof data.settings !== "object") {
    updates.settings = Object.assign({}, DEFAULT_SETTINGS);
  }

  if (Object.keys(updates).length > 0) {
    await chrome.storage.local.set(updates);
  }

  await rebuildRules();
}

chrome.runtime.onInstalled.addListener(function () {
  initializeStorage().catch(function (err) {
    console.error("Focus Lock: failed to initialize storage", err);
  });
});

chrome.runtime.onStartup.addListener(function () {
  rebuildRules().catch(function (err) {
    console.error("Focus Lock: failed to rebuild rules on startup", err);
  });
});

/**
 * Handle the "addSite" message action. Adds a new blockedSites entry with
 * addedAt = now and lockedUntil = now + max(MIN_LOCK_MINUTES, minutes) * 60000.
 * Refuses to overwrite an already-blocked hostname.
 */
async function handleAddSite(message) {
  var hostname = normalizeHostname(message.hostname);
  if (!hostname) {
    return { success: false, error: "Invalid hostname." };
  }

  var data = await chrome.storage.local.get(["blockedSites", "settings"]);
  var blockedSites = data.blockedSites || {};
  var settings = data.settings || DEFAULT_SETTINGS;

  if (blockedSites[hostname]) {
    return {
      success: false,
      error: "That site is already blocked.",
      hostname: hostname
    };
  }

  var requestedMinutes = Number(message.minutes);
  if (!isFinite(requestedMinutes) || requestedMinutes <= 0) {
    requestedMinutes = settings.defaultLockMinutes || MIN_LOCK_MINUTES;
  }

  var addedAt = Date.now();
  var lockedUntil = computeLockedUntil(addedAt, requestedMinutes);

  blockedSites[hostname] = {
    addedAt: addedAt,
    lockedUntil: lockedUntil,
    enabled: true
  };

  await chrome.storage.local.set({ blockedSites: blockedSites });

  return {
    success: true,
    hostname: hostname,
    addedAt: addedAt,
    lockedUntil: lockedUntil
  };
}

/**
 * Handle the "removeSite" message action. Only succeeds once
 * Date.now() >= entry.lockedUntil; otherwise responds with an error and
 * leaves storage untouched.
 */
async function handleRemoveSite(message) {
  var hostname = normalizeHostname(message.hostname);
  if (!hostname) {
    return { success: false, error: "Invalid hostname." };
  }

  var data = await chrome.storage.local.get("blockedSites");
  var blockedSites = data.blockedSites || {};
  var entry = blockedSites[hostname];

  if (!entry) {
    return {
      success: false,
      error: "That site is not currently blocked.",
      hostname: hostname
    };
  }

  var now = Date.now();
  if (now < entry.lockedUntil) {
    return {
      success: false,
      error: "That site is still locked and cannot be removed yet.",
      hostname: hostname,
      lockedUntil: entry.lockedUntil,
      remainingMs: entry.lockedUntil - now
    };
  }

  delete blockedSites[hostname];
  await chrome.storage.local.set({ blockedSites: blockedSites });

  return { success: true, hostname: hostname };
}

/**
 * Handle the "updateSettings" message action. This is the only sanctioned
 * way for the UI to change settings.defaultLockMinutes -- it is validated
 * and floored to MIN_LOCK_MINUTES here so the UI never has to write to
 * chrome.storage directly.
 */
async function handleUpdateSettings(message) {
  var requestedMinutes = Number(message.defaultLockMinutes);
  if (!isFinite(requestedMinutes)) {
    return { success: false, error: "Enter a whole number of minutes." };
  }

  var effectiveMinutes = Math.max(MIN_LOCK_MINUTES, Math.floor(requestedMinutes));

  var data = await chrome.storage.local.get("settings");
  var settings = Object.assign({}, DEFAULT_SETTINGS, data.settings, {
    minLockMinutes: MIN_LOCK_MINUTES,
    defaultLockMinutes: effectiveMinutes
  });

  await chrome.storage.local.set({ settings: settings });

  return { success: true, settings: settings };
}

chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
  if (!message || !message.action) return false;

  if (message.action === "addSite") {
    handleAddSite(message)
      .then(sendResponse)
      .catch(function (err) {
        sendResponse({ success: false, error: String(err && err.message ? err.message : err) });
      });
    return true; // keep the message channel open for the async response
  }

  if (message.action === "removeSite") {
    handleRemoveSite(message)
      .then(sendResponse)
      .catch(function (err) {
        sendResponse({ success: false, error: String(err && err.message ? err.message : err) });
      });
    return true;
  }

  if (message.action === "updateSettings") {
    handleUpdateSettings(message)
      .then(sendResponse)
      .catch(function (err) {
        sendResponse({ success: false, error: String(err && err.message ? err.message : err) });
      });
    return true;
  }

  return false;
});
