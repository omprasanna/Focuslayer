import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { STORAGE_KEYS } from '../src/types/storage.ts';
import type { EmailMonitorConfig, GlobalSettings } from '../src/types/index.ts';
import {
  WEBMAIL_HOST_PATTERNS,
  analyzeSuspiciousEmail,
  type EmailAnalysisResult,
} from '../src/utils/emailSecurity.ts';
import { extractOpenedEmailFromDom } from '../src/utils/webmailExtractor.ts';

const BANNER_HOST_ID = 'focuslayer-email-guard-host';

const DEFAULT_EMAIL_MONITOR_CONFIG: EmailMonitorConfig = {
  enabled: true,
  showInlineBanner: true,
  scanLinks: true,
  scanAttachments: true,
  detectSpoofing: true,
  trustedSenderDomains: [],
};

export default defineContentScript({
  matches: [...WEBMAIL_HOST_PATTERNS],
  runAt: 'document_idle',
  main(ctx) {
    let config: EmailMonitorConfig = { ...DEFAULT_EMAIL_MONITOR_CONFIG };
    let isPaused = false;
    let configLoaded = false;
    let activeFingerprint: string | null = null;
    const reportedFingerprints = new Set<string>();
    const dismissedFingerprints = new Set<string>();
    let debounceTimer: number | null = null;

    function removeBanner(): void {
      document.getElementById(BANNER_HOST_ID)?.remove();
    }

    function renderBanner(result: EmailAnalysisResult): void {
      if (
        !config.showInlineBanner ||
        dismissedFingerprints.has(result.fingerprint)
      ) {
        removeBanner();
        return;
      }

      const existing = document.getElementById(BANNER_HOST_ID);
      if (existing && activeFingerprint === result.fingerprint) {
        return;
      }
      removeBanner();

      const host = document.createElement('div');
      host.id = BANNER_HOST_ID;
      host.style.cssText =
        'position:fixed;top:14px;right:16px;z-index:2147483647;max-width:360px;width:calc(100vw - 32px);pointer-events:auto;';
      const shadow = host.attachShadow({ mode: 'open' });

      const isHigh = result.riskLevel === 'high';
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
          margin-bottom: 3px;
        }
        .meta {
          color: #a1a1aa;
          font-size: 11px;
          margin-bottom: 6px;
          word-break: break-word;
        }
        ul {
          margin: 0 0 10px 16px;
          padding: 0;
          color: #e4e4e7;
          font-size: 11px;
        }
        li { margin-bottom: 2px; }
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
      title.textContent = 'Suspicious Email Detected';
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = isHigh ? 'High Risk' : 'Medium Risk';
      header.append(title, badge);

      const meta = document.createElement('div');
      meta.className = 'meta';
      meta.textContent = `From: ${result.senderMasked} · FocusLayer Local Scan`;

      const list = document.createElement('ul');
      for (const signal of result.signals.slice(0, 3)) {
        const li = document.createElement('li');
        li.textContent = signal.label;
        list.appendChild(li);
      }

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
            payload: { hash: 'email' },
          })
          .catch(() => {
            // Ignore messaging errors if background is restarting.
          });
      });

      const dismissBtn = document.createElement('button');
      dismissBtn.type = 'button';
      dismissBtn.textContent = 'Dismiss';
      dismissBtn.addEventListener('click', () => {
        dismissedFingerprints.add(result.fingerprint);
        removeBanner();
      });

      actions.append(viewBtn, dismissBtn);
      card.append(header, meta, list, actions);
      shadow.appendChild(card);

      (document.body ?? document.documentElement).appendChild(host);
    }

    async function loadSettings(): Promise<void> {
      try {
        const raw = await browser.storage.local.get(STORAGE_KEYS.SETTINGS);
        const settings = raw[STORAGE_KEYS.SETTINGS] as
          | GlobalSettings
          | undefined;
        config = settings?.emailMonitor ?? { ...DEFAULT_EMAIL_MONITOR_CONFIG };
        isPaused = settings?.isPaused === true;
        configLoaded = true;
      } catch {
        configLoaded = false;
      }
    }

    async function scanOpenedEmail(): Promise<void> {
      if (ctx.isInvalid) return;
      if (!configLoaded) {
        await loadSettings();
      }
      if (!configLoaded || !config.enabled || isPaused) {
        activeFingerprint = null;
        removeBanner();
        return;
      }

      const extracted = extractOpenedEmailFromDom(
        document,
        window.location.hostname,
      );
      if (!extracted) {
        activeFingerprint = null;
        removeBanner();
        return;
      }

      const result = analyzeSuspiciousEmail(extracted, config);
      if (!result.flagged) {
        activeFingerprint = null;
        removeBanner();
        return;
      }

      activeFingerprint = result.fingerprint;
      renderBanner(result);

      if (!reportedFingerprints.has(result.fingerprint)) {
        try {
          const res = (await browser.runtime.sendMessage({
            kind: 'FL_REQUEST',
            type: 'REPORT_SUSPICIOUS_EMAIL',
            payload: {
              fingerprint: result.fingerprint,
              provider: result.provider,
              senderDomain: result.senderDomain,
              senderMasked: result.senderMasked,
              subjectPreview: result.subjectPreview,
              riskLevel: result.riskLevel === 'high' ? 'high' : 'medium',
              score: result.score,
              reasons: result.signals.slice(0, 10).map((s) => s.label),
              suspiciousLinkCount: result.suspiciousLinkCount,
              dangerousAttachmentCount: result.dangerousAttachmentCount,
            },
          })) as { ok?: boolean } | undefined;
          if (res?.ok) {
            reportedFingerprints.add(result.fingerprint);
          }
        } catch {
          // Non-fatal: inline banner remains visible; allow retry on next scan.
        }
      }
    }

    function isOwnBannerNode(node: Node): boolean {
      if (node instanceof Element) {
        return (
          node.id === BANNER_HOST_ID ||
          node.closest(`#${BANNER_HOST_ID}`) !== null
        );
      }
      return (
        node.parentElement !== null &&
        node.parentElement.closest(`#${BANNER_HOST_ID}`) !== null
      );
    }

    function scheduleScan(): void {
      if (configLoaded && (!config.enabled || isPaused)) {
        return;
      }
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        void scanOpenedEmail();
      }, 500);
    }

    const observer = new MutationObserver((mutations) => {
      if (configLoaded && (!config.enabled || isPaused)) {
        return;
      }
      const hasExternalMutation = mutations.some((mutation) => {
        if (isOwnBannerNode(mutation.target)) return false;
        const nodes = [...mutation.addedNodes, ...mutation.removedNodes];
        if (nodes.length === 0) return true;
        return nodes.some((node) => !isOwnBannerNode(node));
      });
      if (!hasExternalMutation) return;
      scheduleScan();
    });

    if (document.body) {
      observer.observe(document.body, {
        childList: true,
        subtree: true,
      });
    }

    const onStorageChanged = (
      changes: Record<string, unknown>,
      areaName: string,
    ) => {
      if (areaName !== 'local') return;
      if (STORAGE_KEYS.SETTINGS in changes) {
        void (async () => {
          await loadSettings();
          if (!config.enabled || isPaused) {
            activeFingerprint = null;
            removeBanner();
            if (debounceTimer !== null) {
              window.clearTimeout(debounceTimer);
              debounceTimer = null;
            }
            return;
          }
          scheduleScan();
        })();
      }
    };
    browser.storage.onChanged.addListener(onStorageChanged);

    ctx.addEventListener(window, 'wxt:locationchange', () => {
      scheduleScan();
    });

    ctx.onInvalidated(() => {
      observer.disconnect();
      browser.storage.onChanged.removeListener(onStorageChanged);
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      removeBanner();
    });

    void scanOpenedEmail();
  },
});
