# Privacy Policy — FocusLayer

**Last updated:** December 25, 2026

FocusLayer is a free, open-source, local-first browser extension designed to remove distractions across supported social media sites. Your privacy is fundamental to how FocusLayer is built: **all processing and storage happen strictly on your device.**

## 1. No Data Collection or Transmission

- FocusLayer **does not** collect, transmit, sell, rent, or share any personal or browsing data.
- FocusLayer makes **zero external network requests** to developer-controlled servers or third-party services.
- **Optional custom image URLs:** Built-in blocked-page artwork and uploaded images remain 100% local on your device. If you choose to configure an external `https://` image URL for your Blocked-Page artwork, your browser loads that image directly from the URL you specify.
- FocusLayer **does not** include analytics SDKs, telemetry, crash reporters, advertising networks, or tracking scripts.

## 2. Data Stored Locally on Your Device

FocusLayer stores your preferences and local-only statistics solely on your device using browser-provided storage APIs:

- **`browser.storage.local`:**
  - Filter switch states, visual modifiers, redirect targets, and Context Profiles
  - Focus Schedules and daily site time limits / usage counters
  - Keyword muter filters, channel/account whitelist entries, Element Zapper CSS selectors, Custom Website Blocklist rules, external redirect URLs, and domain exceptions
  - Blocked-Page appearance settings (including optional locally uploaded images stored as base64 data URLs)
  - Optional Friction Lock settings, including a locally hashed (SHA-256) PIN if you choose to set one
  - Optional Password-Protected Website Access settings, including a locally hashed (SHA-256) password and temporary unlock expiry timestamps
  - Rolling 12-week (84-day) local counts of hidden items and redirects, optional per-domain active tab time and visit statistics, optional third-party tracker / tracking-parameter detection logs, local sanitized blocked-threat logs (`fl:threat_log` — domain, category, and query/hash/credential-stripped URL only, capped at 500 events), local masked suspicious-email alert logs (`fl:email_alert_log` — masked sender address, 80-char subject preview, provider, and risk reasons; raw email bodies are never stored; capped at 500 events), and local redacted personal-information leak logs (`fl:pii_leak_log` — redacted previews only, capped at 500 events; raw cards, SSNs, API keys, and passwords are never stored; all strictly on-device, toggleable and clearable anytime in **Options → Reports**)
  - Optional locally SHA-256 hashed monitored identities (masked email/phone previews and hashes only; never included in exported JSON backups)
- **`sessionStorage` (per tab, cleared when the tab closes):**
  - Cached CSS rule keys used to prevent flash of unstyled content (FOUC) at page load
  - Temporary Intentionality Prompt acknowledgment and break timer state

None of this data leaves your browser unless you explicitly export a JSON backup file yourself.

## 3. Browser Permissions & Why They Are Needed

FocusLayer requests only the minimum Manifest V3 permissions required for its features:

- **`storage`:** Saves your configuration, profiles, schedules, limits, custom blocklists, and local-only statistics on your device.
- **`tabs`:** Identifies the active tab for the popup controls (including quick-blocking websites), optional local-only browser-wide active tab time tracking, local daily time limits, and live settings updates across open tabs.
- **`alarms`:** Runs local Focus Schedules and periodic daily limit resets in the background service worker.
- **`declarativeNetRequest`:** Compiles your local Custom Website Blocklist and domain exception rules into on-device MV3 network redirect/allow rules with zero remote servers.
- **`webRequest`:** Performs read-only, strictly on-device observation of network requests to detect and count third-party trackers and URL tracking parameters, to inspect URLs locally for phishing, malware, browser cryptominer, and scam protection, and to check URL query/hash parameters locally for exposed secrets or PII in **Options → Reports** and the Popup. FocusLayer never modifies request payloads or transmits browsing, tracker, threat, or PII data off your device.
- **Host permissions (`youtube.com`, `facebook.com`, `instagram.com`, `x.com`, `twitter.com`, `reddit.com`, `linkedin.com`, `tiktok.com` and `<all_urls>`):**
  - The main distraction-blocking content script (`content.js`: CSS/DOM hiding, media muting, Element Zapper, and Intentionality/Limit overlays) runs **exclusively** on the 7 supported social media platforms listed above.
  - A lightweight, 100% local `adult-guard` content script runs on `http(s)` pages only when **Adult Content Blocking → Smart Page Content & RTA Detection** is enabled to check RTA meta tags, age gates, page titles, and headings on-device with zero network requests and zero data stored or transmitted.
  - A lightweight, 100% local `email-guard` content script runs on supported webmail domains (Gmail, Outlook Web, Yahoo Mail, Proton Mail, and Zoho Mail) strictly in memory when **Suspicious Email Monitoring** is enabled to check phishing links, sender spoofing, and risky attachment names with zero network requests and zero email body persistence.
  - A lightweight, 100% local `pii-guard` content script runs on `http(s)` pages when **Personal Information Leak Monitoring** is enabled to warn on pasted/entered cards, SSNs, API keys, monitored identities, or unencrypted HTTP password fields with zero network requests and zero raw value storage.
  - `<all_urls>` is used strictly for those local-only features and so your optional Custom Website Blocklist, Adult Content Blocking, and Threat Protection can enforce local MV3 `declarativeNetRequest` redirects (to the local FocusLayer Blocked Page or a URL you choose). FocusLayer never collects or transmits browsing activity from any website.

## 4. User Control & Data Deletion

You have full control over all data stored locally by FocusLayer:

- **Export / Import:** Back up or restore your settings as a local JSON file in **Options → Backup & Settings**. (Friction Lock PIN hashes, Site Access password hashes, and monitored identity hashes are never included in exported files.)
- **Clear History:** Delete local 12-week hidden-item, redirect, browser-wide usage, tracker detection logs, blocked threat logs, suspicious email alert logs, and personal information leak logs anytime in **Options → Reports**.
- **Reset All Data:** Erase all stored settings and rules in **Options → Backup & Settings**.
- **Uninstall:** Removing FocusLayer from your browser automatically deletes all extension data stored in `browser.storage.local`.

## 5. Changes to This Policy

Because FocusLayer is open-source, any updates to this Privacy Policy will be committed directly to this repository along with an updated date at the top of this file.

## 6. Contact

If you have questions about this Privacy Policy or FocusLayer's privacy practices, please open an issue on GitHub:
https://github.com/omprasanna/Focuslayer/issues
