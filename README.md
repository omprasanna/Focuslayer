# FocusLayer

Local-first, cross-browser Manifest V3 extension that removes short-form video feeds, algorithmic recommendations, vanity metrics, and UI clutter across **YouTube, Facebook, Instagram, X (Twitter), Reddit, LinkedIn, and TikTok Web**.

Zero external network calls, zero telemetry, 100% free and open-source under the [MIT License](./LICENSE).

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

## License

MIT — see [LICENSE](./LICENSE).
