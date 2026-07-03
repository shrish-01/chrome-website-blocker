# Focus Lock

A Chrome extension that blocks distracting sites and won't let you remove the
block early — you set it, you're stuck with it.

## Loading the extension in Chrome

1. Open `chrome://extensions` in Chrome.
2. Turn on **Developer mode** (top-right toggle).
3. Click **Load unpacked**.
4. Select this folder (`chrome-website-blocker`).
5. The "Focus Lock" icon appears in your toolbar. Pin it if you'd like it
   always visible (puzzle-piece icon → pin).

No build step, no npm install — it's plain HTML/CSS/JS. There's no custom
toolbar icon bundled (see note below), so Chrome shows a generic placeholder
icon; that's expected and doesn't affect functionality.

## How blocking works

- **Popup** (click the toolbar icon) lets you quick-block a few common
  distraction sites (YouTube, Twitter/X, Instagram, LinkedIn) or type in any
  hostname to block it.
- **Options page** (right-click the icon → Options, or the "Options" link in
  the popup) offers the same blocking tools plus a setting for how long new
  blocks last by default.
- Adding a site sends an `addSite` message to the background service worker,
  which is the only piece of code allowed to write to `chrome.storage`. It
  records `addedAt` and `lockedUntil` timestamps for that hostname.
- The background worker keeps a set of Chrome `declarativeNetRequest` rules
  in sync with the blocked-sites list. Any request to a blocked hostname's
  main frame is redirected to `blocked.html`, which shows a live countdown
  until the lock expires.
- This redirect works even if the service worker is asleep, since
  `declarativeNetRequest` rules are enforced by Chrome itself.

## The 15-minute-minimum guarantee

- `MIN_LOCK_MINUTES` (15) is defined once, in `common.js`, and is treated as
  an absolute floor everywhere a lock duration is computed.
- When you block a site, the background worker computes
  `lockedUntil = addedAt + max(15, requestedMinutes) * 60000` — so even if
  you (or a bug in the UI) requested a shorter duration, the real lock is
  never less than 15 minutes.
- **You cannot remove a site early.** `removeSite` requests are rejected by
  the background worker until `Date.now() >= lockedUntil`. There is no
  button, storage edit from the UI, or code path that bypasses this — all
  storage writes to `blockedSites` go through the background worker, which
  enforces the check.
- As defense in depth, the background worker also watches
  `chrome.storage.onChanged` for the `blockedSites` key. If an entry is ever
  deleted or its `lockedUntil` shortened while still locked (e.g. someone
  edits storage directly via the DevTools console), the worker reverts the
  change automatically.
- The **default lock duration** setting on the Options page (how long newly
  added sites are locked for) can be raised above 15 minutes, but never
  lowered below it — the input, and the background worker independently,
  both enforce the 15-minute floor.

## Notes on this build

- No app icons are bundled (no `icons/` folder existed), so the `icons` and
  `action.default_icon` manifest fields were left out rather than pointing
  at files that don't exist. Chrome will show a default placeholder icon.
  Add real PNGs at `icons/icon16.png`, `icons/icon48.png`, and
  `icons/icon128.png` and re-add those manifest fields if you want a custom
  icon.
