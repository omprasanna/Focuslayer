import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { STORAGE_KEYS } from '../src/types/storage.ts';
import type {
  AdultContentConfig,
  DomainExceptionEntry,
  GlobalSettings,
} from '../src/types/index.ts';
import {
  classifyAdultPageContent,
  isPrivateOrLoopbackHost,
  isSafeContentScanHost,
} from '../src/utils/adultContentFilter.ts';
import {
  extractRegistrableHost,
  matchesDomainRule,
} from '../src/utils/domainMatcher.ts';

function getMetaContent(selectors: readonly string[]): string {
  const parts: string[] = [];
  for (const selector of selectors) {
    const el = document.querySelector(selector);
    const content = el?.getAttribute('content')?.trim();
    if (content) parts.push(content);
  }
  return parts.join(' ');
}

function silenceAllMedia(): void {
  const media = document.querySelectorAll('video, audio');
  for (const el of media) {
    try {
      const m = el as HTMLMediaElement;
      m.muted = true;
      m.pause();
    } catch {
      // Ignore media errors on cross-origin or detached elements.
    }
  }
}

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  runAt: 'document_end',
  main(ctx) {
    let reported = false;
    let recheckTimer: number | null = null;

    async function inspectPage(): Promise<boolean> {
      if (reported || ctx.isInvalid) return false;

      let raw: Record<string, unknown>;
      try {
        raw = await browser.storage.local.get([
          STORAGE_KEYS.SETTINGS,
          STORAGE_KEYS.DOMAIN_EXCEPTIONS,
        ]);
      } catch {
        return false;
      }

      const settings = raw[STORAGE_KEYS.SETTINGS] as GlobalSettings | undefined;
      const adultContent: AdultContentConfig | undefined =
        settings?.adultContent;
      if (
        !adultContent?.enabled ||
        adultContent.scanPageContent === false ||
        settings?.isPaused
      ) {
        return false;
      }

      const url = window.location.href;
      const host = extractRegistrableHost(url);
      if (!host || isPrivateOrLoopbackHost(host) || isSafeContentScanHost(host)) {
        return false;
      }
      if (adultContent.allowExceptions) {
        const exceptions = raw[STORAGE_KEYS.DOMAIN_EXCEPTIONS] as
          | DomainExceptionEntry[]
          | undefined;
        if (
          Array.isArray(exceptions) &&
          exceptions.some((entry) => entry.enabled && matchesDomainRule(url, entry))
        ) {
          return false;
        }
      }

      const metaRating = getMetaContent([
        'meta[name="rating" i]',
        'meta[name="classification" i]',
        'meta[property="rating" i]',
      ]);
      const metaDescription = getMetaContent([
        'meta[name="description" i]',
        'meta[property="og:title" i]',
        'meta[property="og:description" i]',
      ]);
      const metaKeywords = getMetaContent(['meta[name="keywords" i]']);
      const headingNodes = document.querySelectorAll('h1, h2');
      const headings: string[] = [];
      for (let i = 0; i < Math.min(headingNodes.length, 6); i += 1) {
        const txt = headingNodes[i]?.textContent?.trim();
        if (txt) headings.push(txt);
      }
      const bodySample = (document.body?.innerText ?? '').slice(0, 2000);

      const result = classifyAdultPageContent({
        url,
        title: document.title,
        metaRating,
        metaDescription,
        metaKeywords,
        headings: headings.join(' '),
        bodySample,
      });

      if (!result.isAdult) return true;

      reported = true;
      // Hide explicit content immediately and stop media before checking with background.
      const prevDisplay = document.documentElement.style.getPropertyValue('display');
      const prevPriority = document.documentElement.style.getPropertyPriority('display');
      document.documentElement.style.setProperty('display', 'none', 'important');
      silenceAllMedia();

      try {
        const res = (await browser.runtime.sendMessage({
          kind: 'FL_REQUEST',
          type: 'REPORT_ADULT_PAGE_DETECTED',
          payload: {
            url,
            score: result.score,
            signals: result.signals.slice(0, 10),
          },
        })) as
          | { ok: true; data: { blocked: boolean; redirectUrl: string | null } }
          | { ok: false; error: string; message: string }
          | undefined;
        if (res && res.ok) {
          if (res.data.blocked) {
            return false;
          }
          // Background authoritatively allowed this page (unlock/exception/pause).
          if (prevDisplay) {
            document.documentElement.style.setProperty(
              'display',
              prevDisplay,
              prevPriority,
            );
          } else {
            document.documentElement.style.removeProperty('display');
          }
          return false;
        }
      } catch {
        // Fallback to local redirect below if background wakeup failed.
      }

      try {
        const params = new URLSearchParams({
          reason: 'adult_content',
          label: 'Smart Page Content Filter',
        });
        if (host) params.set('domain', host);
        window.location.replace(
          `${browser.runtime.getURL('/blocked.html')}?${params.toString()}`,
        );
      } catch {
        // Page remains hidden if redirect is unavailable.
      }
      return false;
    }

    void inspectPage().then((shouldRecheck) => {
      if (shouldRecheck && !reported && !ctx.isInvalid) {
        // One delayed re-check for JS-rendered SPAs that populate title/DOM late.
        recheckTimer = window.setTimeout(() => {
          recheckTimer = null;
          void inspectPage();
        }, 1200);
      }
    });

    ctx.onInvalidated(() => {
      if (recheckTimer !== null) {
        window.clearTimeout(recheckTimer);
        recheckTimer = null;
      }
    });
  },
});
