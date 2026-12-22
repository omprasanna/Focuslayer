# Privacy Policy — FocusLayer

**Last updated:** December 22, 2026

FocusLayer is a free, open-source, local-first browser extension designed to remove distractions across supported social media sites. Your privacy is fundamental to how FocusLayer is built: **all processing and storage happen strictly on your device.**

## 1. No Data Collection or Transmission

- FocusLayer **does not** collect, transmit, sell, rent, or share any personal or browsing data.
- FocusLayer makes **zero external network requests** to developer-controlled servers or third-party services.
- FocusLayer **does not** include analytics SDKs, telemetry, crash reporters, advertising networks, or tracking scripts.

## 2. Data Stored Locally on Your Device

FocusLayer stores your preferences and local-only statistics solely on your device using browser-provided storage APIs:

- **`browser.storage.local`:**
  - Filter switch states, visual modifiers, redirect targets, and Context Profiles
  - Focus Schedules and daily site time limits / usage counters
  - Keyword muter filters, channel/account whitelist entries, and Element Zapper CSS selectors
  - Optional Friction Lock settings, including a locally hashed (SHA-256) PIN if you choose to set one
  - Rolling 12-week (84-day) local counts of hidden items and redirects displayed in your Reports tab
- **`sessionStorage` (per tab, cleared when the tab closes):**
  - Cached CSS rule keys used to prevent flash of unstyled content (FOUC) at page load
  - Temporary Intentionality Prompt acknowledgment and break timer state

None of this data leaves your browser unless you explicitly export a JSON backup file yourself.

## 3. Browser Permissions & Why They Are Needed

FocusLayer requests only the minimum Manifest V3 permissions required for its features:

- **`storage`:** Saves your configuration, profiles, schedules, limits, and local-only statistics on your device.
- **`tabs`:** Identifies the active supported social media tab for the popup controls, local daily time tracking, and live settings updates across open tabs.
- **`alarms`:** Runs local Focus Schedules and periodic daily limit resets in the background service worker.
- **Host permissions (`youtube.com`, `facebook.com`, `instagram.com`, `x.com`, `twitter.com`, `reddit.com`, `linkedin.com`, `tiktok.com`):** Applies user-selected CSS/DOM hiding, media muting, Element Zapper, Intentionality/Limit overlays, and redirects exclusively on those supported websites. FocusLayer does not access other websites.

## 4. User Control & Data Deletion

You have full control over all data stored locally by FocusLayer:

- **Export / Import:** Back up or restore your settings as a local JSON file in **Options → Backup & Settings**. (Friction Lock PIN hashes are never included in exported files.)
- **Clear History:** Delete local 12-week hidden-item and redirect statistics anytime in **Options → Reports**.
- **Reset All Data:** Erase all stored settings and rules in **Options → Backup & Settings**.
- **Uninstall:** Removing FocusLayer from your browser automatically deletes all extension data stored in `browser.storage.local`.

## 5. Changes to This Policy

Because FocusLayer is open-source, any updates to this Privacy Policy will be committed directly to this repository along with an updated date at the top of this file.

## 6. Contact

If you have questions about this Privacy Policy or FocusLayer's privacy practices, please open an issue on GitHub:
https://github.com/omprasanna/Focuslayer/issues
