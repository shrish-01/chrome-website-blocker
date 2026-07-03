// common.js
// Shared constants and helpers for Focus Lock.
// Loaded by the service worker via importScripts('common.js') and by
// popup.html / options.html via a classic <script src="common.js"> tag,
// so this file must not use ES module syntax (no import/export).

(function (root) {
  "use strict";

  // Prebuilt quick-add sites shown in the popup UI and used by matching logic.
  var PREBUILT_SITES = [
    { label: "YouTube", hostnames: ["youtube.com", "www.youtube.com", "m.youtube.com"] },
    { label: "Twitter / X", hostnames: ["twitter.com", "x.com"] },
    { label: "Instagram", hostnames: ["instagram.com", "www.instagram.com"] },
    { label: "LinkedIn", hostnames: ["linkedin.com", "www.linkedin.com"] }
  ];

  // Absolute floor for how long a newly-added site stays locked, in minutes.
  // No code path may create/accept a lock shorter than this.
  var MIN_LOCK_MINUTES = 15;

  // Default settings object used to seed chrome.storage.local on install.
  var DEFAULT_SETTINGS = {
    minLockMinutes: MIN_LOCK_MINUTES,
    defaultLockMinutes: MIN_LOCK_MINUTES
  };

  /**
   * Compute the lockedUntil epoch-ms timestamp for a new/updated block entry.
   * Enforces the MIN_LOCK_MINUTES floor no matter what the caller requests.
   * @param {number} addedAt - epoch ms when the entry was created.
   * @param {number} minutes - requested lock duration in minutes.
   * @returns {number} epoch ms timestamp the entry is locked until.
   */
  function computeLockedUntil(addedAt, minutes) {
    var requested = Number(minutes);
    if (!isFinite(requested) || requested <= 0) {
      requested = MIN_LOCK_MINUTES;
    }
    var effectiveMinutes = Math.max(MIN_LOCK_MINUTES, requested);
    return addedAt + effectiveMinutes * 60000;
  }

  /**
   * Normalize arbitrary user input (bare hostname or full URL) down to a
   * plain hostname suitable for use as a blockedSites key / urlFilter match.
   * @param {string} input
   * @returns {string} lowercased hostname, or "" if input was unusable.
   */
  function normalizeHostname(input) {
    if (!input) return "";
    var host = String(input).trim().toLowerCase();
    if (!host) return "";
    // Strip a protocol if the user pasted a full URL.
    host = host.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
    // Drop any path / query / hash.
    host = host.split("/")[0];
    // Drop a port if present.
    host = host.split(":")[0];
    // Drop a trailing dot (fully-qualified domain names).
    host = host.replace(/\.$/, "");
    return host;
  }

  /**
   * Format a millisecond duration as H:MM:SS (or M:SS if under an hour).
   * @param {number} ms - non-negative duration in milliseconds.
   * @returns {string}
   */
  function formatDuration(ms) {
    var totalSeconds = Math.max(0, Math.floor(ms / 1000));
    var hours = Math.floor(totalSeconds / 3600);
    var minutes = Math.floor((totalSeconds % 3600) / 60);
    var seconds = totalSeconds % 60;
    var pad = function (n) { return n < 10 ? "0" + n : String(n); };
    if (hours > 0) {
      return hours + ":" + pad(minutes) + ":" + pad(seconds);
    }
    return minutes + ":" + pad(seconds);
  }

  root.FocusLockCommon = {
    PREBUILT_SITES: PREBUILT_SITES,
    MIN_LOCK_MINUTES: MIN_LOCK_MINUTES,
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    computeLockedUntil: computeLockedUntil,
    normalizeHostname: normalizeHostname,
    formatDuration: formatDuration
  };
})(typeof self !== "undefined" ? self : this);
