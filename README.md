# FocusLayer

Local-first, cross-browser Manifest V3 extension that removes short-form video feeds, algorithmic recommendations, vanity metrics, and UI clutter across **YouTube, Facebook, Instagram, X (Twitter), Reddit, LinkedIn, and TikTok Web**.

Zero external network calls, zero telemetry, 100% free and open-source under the [MIT License](./LICENSE).

## Installation (Prebuilt Release `v0.1.3`)

Download the prebuilt extension archive for your browser from the **[`v0.1.3` GitHub Release](https://github.com/omprasanna/Focuslayer/releases/tag/v0.1.3)**:

| Browser | Release Archive |
| --- | --- |
| Google Chrome, Microsoft Edge, Brave, Arc, & Chromium | [`focuslayer-0.1.3-chrome.zip`](https://github.com/omprasanna/Focuslayer/releases/download/v0.1.3/focuslayer-0.1.3-chrome.zip) |
| Mozilla Firefox (109+) | [`focuslayer-0.1.3-firefox.zip`](https://github.com/omprasanna/Focuslayer/releases/download/v0.1.3/focuslayer-0.1.3-firefox.zip) |
| Apple Safari (macOS — build from source) | [`focuslayer-0.1.3-sources.zip`](https://github.com/omprasanna/Focuslayer/releases/download/v0.1.3/focuslayer-0.1.3-sources.zip) |

### Google Chrome (and Brave / Arc / Chromium)

1. Download **`focuslayer-0.1.3-chrome.zip`** and extract it to a permanent folder on your computer.
   > Keep this folder in place — unpacked extensions load directly from it.
2. Open `chrome://extensions` in the address bar.
3. Toggle **Developer mode** on (top-right corner).
4. Click **Load unpacked** and select the extracted folder that contains `manifest.json`.
5. Click the **Extensions** (puzzle piece) icon in the toolbar and pin **FocusLayer** for quick access.

### Microsoft Edge

1. Download **`focuslayer-0.1.3-chrome.zip`** and extract it to a permanent folder on your computer.
2. Open `edge://extensions` in the address bar.
3. Toggle **Developer mode** on (left sidebar).
4. Click **Load unpacked** and select the extracted folder that contains `manifest.json`.
5. Open the **Extensions** icon in the toolbar and pin **FocusLayer**.

### Mozilla Firefox (109+)

Download **`focuslayer-0.1.3-firefox.zip`**, then choose one of the options below:

#### Option A: Standard Firefox (Temporary Add-on)

1. Extract `focuslayer-0.1.3-firefox.zip` to a folder.
2. Open `about:debugging#/runtime/this-firefox` in the address bar.
3. Click **Load Temporary Add-on…** and select `manifest.json` inside the extracted folder (or select `focuslayer-0.1.3-firefox.zip` directly).
   > Note: Standard Firefox removes temporary add-ons when you close the browser.

#### Option B: Persistent Install (Developer Edition / Nightly / ESR / LibreWolf / Zen)

1. Open `about:config`, search for `xpinstall.signatures.required`, and set it to `false`.
2. Open `about:addons`, click the gear icon, choose **Install Add-on From File…**, and select `focuslayer-0.1.3-firefox.zip`.

#### Granting MV3 Site Permissions in Firefox

Firefox MV3 may require approving host permissions before filtering runs:

1. Open `about:addons` → **FocusLayer** → **Permissions and Data**.
2. Enable site access for the supported platforms (or click the **FocusLayer** toolbar icon on a supported site and allow access).

### Apple Safari (macOS)

Safari does not load unpacked `.zip` files directly — extensions must be wrapped in a lightweight local macOS app using Xcode.

**Prerequisites:** macOS with [Xcode](https://developer.apple.com/xcode/) and Node.js installed.

1. Download and extract **`focuslayer-0.1.3-sources.zip`** (or clone this repository), then build the Safari MV3 bundle:
   ```bash
   npm install
   npm run build:safari
   ```
2. Convert the `.output/safari-mv3` bundle into an Xcode project:
   ```bash
   xcrun safari-web-extension-converter .output/safari-mv3 --app-name FocusLayer --bundle-identifier dev.focuslayer.FocusLayer
   ```
3. In Xcode, press **Run (`⌘R`)** to build and launch the **FocusLayer** host app once.
4. In Safari, allow unsigned local extensions:
   - Open **Safari → Settings → Advanced** and check **Show features for web developers**.
   - Open **Safari → Settings → Developer** and check **Allow unsigned extensions**.
   > Note: Safari resets **Allow unsigned extensions** each time Safari is quit.
5. Open **Safari → Settings → Extensions**, enable **FocusLayer**, and grant website access permissions for the supported sites.

### First-Time Setup & Updating

- **Zero-Noise Default:** FocusLayer ships with all switches turned **OFF**, so nothing changes until you enable rules from the popup or configure profiles, schedules, daily site limits, and Friction Locks in the **Options Dashboard**.
- **Updating later:** Download the newer release zip, extract it over the same folder, and click the **Reload** icon on `chrome://extensions` or `edge://extensions` (or reload the temporary add-on in Firefox).

## Tech Stack

- [WXT](https://wxt.dev/) (Manifest V3 toolchain targeting Chromium, Firefox, and Safari)
- React + TypeScript (strict mode) + Tailwind CSS
- Zod & Lucide React

## Development & Build Commands

```bash
# Install dependencies
npm install

# Prepare WXT types and run TypeScript typecheck
npm run compile
# (alias: npm run typecheck)

# Run unit tests
npm test

# Start development server
npm run dev              # Chromium (MV3)
npm run dev:firefox      # Firefox (MV3)

# Production builds
npm run build            # Chromium (MV3) -> .output/chrome-mv3/
npm run build:firefox    # Firefox (MV3)  -> .output/firefox-mv3/
npm run build:safari     # Safari (MV3)   -> .output/safari-mv3/

# Package release archives
npm run zip              # Chromium zip
npm run zip:firefox      # Firefox zip
```

## Project Structure

```text
entrypoints/
  background.ts          # MV3 background service worker
  content/index.ts       # Content script (runs at document_start)
  popup/                 # Extension popup UI
  options/               # Extension options dashboard
src/
  types/                 # Shared TypeScript types & Zod schemas
  storage/               # Typed browser.storage.local layer
  messaging/             # Internal messaging protocol
  sites/                 # Per-platform selector maps & rules
  engine/                # CSS/DOM filtering engine & SPA hooks
  components/            # Shared React UI components
  styles/tailwind.css    # Tailwind CSS entry
```

## Privacy

FocusLayer is 100% local-first with zero external network calls and zero telemetry — see [PRIVACY.md](./PRIVACY.md).

## License

MIT — see [LICENSE](./LICENSE).
