import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { STORAGE_KEYS } from '../src/types/storage.ts';
import type {
  GlobalSettings,
  PiiLeakSource,
  PiiMonitorConfig,
} from '../src/types/index.ts';
import {
  detectPiiInText,
  isPrivateOrLoopbackHost,
  matchMonitoredIdentitiesInText,
  type PiiDetection,
} from '../src/utils/piiSecurity.ts';

const BANNER_HOST_ID = 'focuslayer-pii-guard-host';

const DEFAULT_PII_MONITOR_CONFIG: PiiMonitorConfig = {
  enabled: true,
  showInlineBanner: true,
  scanUrls: true,
  scanForms: true,
  warnInsecureHttp: true,
  monitoredIdentities: [],
  trustedDomains: [],
};

function isDomainTrusted(
  hostname: string,
  trustedDomains: readonly string[],
): boolean {
  const bare = hostname.trim().toLowerCase().replace(/\.+$/, '');
  return trustedDomains.some(
    (entry) => bare === entry || bare.endsWith(`.${entry}`),
  );
}

function getEditableElementValue(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null;
  if (target instanceof HTMLInputElement) {
    const type = (target.type || 'text').toLowerCase();
    if (
      type === 'password' ||
      type === 'hidden' ||
      type === 'checkbox' ||
      type === 'radio' ||
      type === 'file' ||
      type === 'submit' ||
      type === 'button' ||
      type === 'reset'
    ) {
      return null;
    }
    return target.value;
  }
  if (target instanceof HTMLTextAreaElement) {
    return target.value;
  }
  if (target instanceof HTMLElement && target.isContentEditable) {
    return target.innerText ?? target.textContent ?? '';
  }
  return null;
}

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  runAt: 'document_idle',
  main(ctx) {
    let config: PiiMonitorConfig = { ...DEFAULT_PII_MONITOR_CONFIG };
    let isPaused = false;
    let configLoaded = false;
    const reportedKeys = new Set<string>();
    const dismissedKeys = new Set<string>();
    let debounceTimer: number | null = null;

    function removeBanner(): void {
      document.getElementById(BANNER_HOST_ID)?.remove();
    }

    function renderBanner(detection: PiiDetection, dismissKey: string): void {
      if (!config.showInlineBanner || dismissedKeys.has(dismissKey)) {
        return;
      }

      removeBanner();

      const host = document.createElement('div');
      host.id = BANNER_HOST_ID;
      host.style.cssText =
        'position:fixed;bottom:16px;right:16px;z-index:2147483647;max-width:360px;width:calc(100vw - 32px);pointer-events:auto;';
      const shadow = host.attachShadow({ mode: 'open' });

      const isHigh = detection.severity === 'high';
      const accent = isHigh ? '#dc2626' : '#d97706';
      const accentBg = isHigh ? '#fef2f2' : '#fffbeb';
      const accentBorder = isHigh ? '#fecaca' : '#fde68a';

      const style = document.createElement('style');
      style.textContent = `
        :host { all: initial; }
        .card {
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          background: #111113;
          color: #f4f4f5;
          border: 1px solid ${accent};
          border-radius: 10px;
          padding: 12px 14px;
          box-shadow: 0 12px 28px rgba(0, 0, 0, 0.45);
          font-size: 12px;
          line-height: 1.4;
        }
        .header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          margin-bottom: 6px;
        }
        .badge {
          display: inline-block;
          background: ${accentBg};
          color: ${accent};
          border: 1px solid ${accentBorder};
          border-radius: 4px;
          padding: 1px 6px;
          font-size: 10px;
          font-weight: 700;
          letter-spacing: 0.04em;
          text-transform: uppercase;
        }
        .title {
          font-weight: 600;
          font-size: 12.5px;
        }
        .body {
          color: #e4e4e7;
          font-size: 11.5px;
          margin-bottom: 6px;
        }
        .preview {
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
          font-size: 11px;
          color: #a1a1aa;
          background: #18181b;
          border: 1px solid #27272a;
          border-radius: 5px;
          padding: 4px 8px;
          margin-bottom: 10px;
          word-break: break-all;
        }
        .actions {
          display: flex;
          align-items: center;
          gap: 8px;
        }
        button {
          cursor: pointer;
          border-radius: 6px;
          padding: 5px 10px;
          font-size: 11px;
          font-weight: 600;
          border: 1px solid #3f3f46;
          background: #27272a;
          color: #f4f4f5;
        }
        button.primary {
          background: ${accent};
          border-color: ${accent};
          color: #ffffff;
        }
      `;
      shadow.appendChild(style);

      const card = document.createElement('div');
      card.className = 'card';
      card.setAttribute('role', 'alert');

      const header = document.createElement('div');
      header.className = 'header';
      const title = document.createElement('span');
      title.className = 'title';
      title.textContent = 'Sensitive Data Warning';
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = isHigh ? 'High Risk' : 'Caution';
      header.append(title, badge);

      const body = document.createElement('div');
      body.className = 'body';
      body.textContent = `${detection.label}. FocusLayer never stores raw values.`;

      const preview = document.createElement('div');
      preview.className = 'preview';
      preview.textContent = detection.redactedPreview;

      const actions = document.createElement('div');
      actions.className = 'actions';
      const viewBtn = document.createElement('button');
      viewBtn.className = 'primary';
      viewBtn.type = 'button';
      viewBtn.textContent = 'View in Settings';
      viewBtn.addEventListener('click', () => {
        void browser.runtime
          .sendMessage({
            kind: 'FL_REQUEST',
            type: 'OPEN_OPTIONS_PAGE',
            payload: { hash: 'pii' },
          })
          .catch(() => {
            // Ignore messaging errors if background is restarting.
          });
      });

      const dismissBtn = document.createElement('button');
      dismissBtn.type = 'button';
      dismissBtn.textContent = 'Dismiss';
      dismissBtn.addEventListener('click', () => {
        dismissedKeys.add(dismissKey);
        removeBanner();
      });

      actions.append(viewBtn, dismissBtn);
      card.append(header, body, preview, actions);
      shadow.appendChild(card);

      (document.body ?? document.documentElement).appendChild(host);
    }

    async function loadSettings(): Promise<void> {
      try {
        const raw = await browser.storage.local.get(STORAGE_KEYS.SETTINGS);
        const settings = raw[STORAGE_KEYS.SETTINGS] as
          | GlobalSettings
          | undefined;
        config = settings?.piiMonitor ?? { ...DEFAULT_PII_MONITOR_CONFIG };
        isPaused = settings?.isPaused === true;
        configLoaded = true;
      } catch {
        configLoaded = false;
      }
    }

    function canScanPage(): boolean {
      if (ctx.isInvalid || !config.enabled || isPaused) return false;
      const host = window.location.hostname;
      if (isPrivateOrLoopbackHost(host)) return false;
      if (isDomainTrusted(host, config.trustedDomains)) return false;
      return true;
    }

    async function reportDetection(
      detection: PiiDetection,
      source: PiiLeakSource,
    ): Promise<void> {
      const key = `${detection.type}:${source}:${detection.redactedPreview}`;
      renderBanner(detection, key);

      if (reportedKeys.has(key)) return;
      reportedKeys.add(key);
      try {
        const res = (await browser.runtime.sendMessage({
          kind: 'FL_REQUEST',
          type: 'REPORT_PII_LEAK',
          payload: {
            leakType: detection.type,
            severity: detection.severity,
            source,
            label: detection.label,
            redactedPreview: detection.redactedPreview,
          },
        })) as { ok?: boolean } | undefined;
        if (!res?.ok) {
          reportedKeys.delete(key);
        }
      } catch {
        reportedKeys.delete(key);
      }
    }

    async function inspectText(
      text: string,
      source: PiiLeakSource,
    ): Promise<void> {
      if (!configLoaded) {
        await loadSettings();
      }
      if (!canScanPage() || !config.scanForms) return;
      if (!text || text.length < 7) return;

      const detections = detectPiiInText(text);
      const identityMatches =
        config.monitoredIdentities.length > 0
          ? await matchMonitoredIdentitiesInText(
              text,
              config.monitoredIdentities,
            )
          : [];
      const first = detections[0] ?? identityMatches[0];
      if (!first) return;
      await reportDetection(first, source);
    }

    ctx.addEventListener(
      document,
      'focusin',
      (event: Event) => {
        const target = event.target;
        if (!(target instanceof HTMLInputElement)) return;
        if ((target.type || '').toLowerCase() !== 'password') return;
        if (window.location.protocol !== 'http:') return;

        void (async () => {
          if (!configLoaded) await loadSettings();
          if (!canScanPage() || !config.warnInsecureHttp) return;
          await reportDetection(
            {
              type: 'insecure_password',
              severity: 'high',
              label: 'Password field on an unencrypted HTTP page',
              redactedPreview: `http://${window.location.hostname}`,
            },
            'form_input',
          );
        })();
      },
      true,
    );

    ctx.addEventListener(
      document,
      'paste',
      (event: Event) => {
        if (!(event instanceof ClipboardEvent)) return;
        const pasted = event.clipboardData?.getData('text/plain') ?? '';
        if (!pasted) return;
        const editable = getEditableElementValue(event.target);
        if (editable === null) return;
        void inspectText(pasted, 'clipboard_paste');
      },
      true,
    );

    ctx.addEventListener(
      document,
      'change',
      (event: Event) => {
        const value = getEditableElementValue(event.target);
        if (value === null || value.length < 7) return;
        if (debounceTimer !== null) {
          window.clearTimeout(debounceTimer);
        }
        debounceTimer = window.setTimeout(() => {
          debounceTimer = null;
          void inspectText(value, 'form_input');
        }, 250);
      },
      true,
    );

    const onStorageChanged = (
      changes: Record<string, unknown>,
      areaName: string,
    ) => {
      if (areaName !== 'local') return;
      if (STORAGE_KEYS.SETTINGS in changes) {
        void (async () => {
          await loadSettings();
          if (!config.enabled || isPaused) {
            removeBanner();
          }
        })();
      }
    };
    browser.storage.onChanged.addListener(onStorageChanged);

    ctx.onInvalidated(() => {
      browser.storage.onChanged.removeListener(onStorageChanged);
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      removeBanner();
    });

    void loadSettings();
  },
});
