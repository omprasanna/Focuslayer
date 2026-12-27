import { describe, expect, it } from 'vitest';
import {
  generateUninstallLockPolicy,
  matchBrowserTamperUrl,
} from '../tamperProtection.ts';

describe('tamperProtection', () => {
  describe('matchBrowserTamperUrl', () => {
    it('matches Chrome, Edge, Brave, Opera, Vivaldi, and Firefox extension pages', () => {
      for (const url of [
        'chrome://extensions/',
        'chrome://extensions/?id=abcdef',
        'edge://extensions',
        'brave://extensions/',
        'opera://extensions',
        'vivaldi://extensions',
        'about:addons',
      ]) {
        const hit = matchBrowserTamperUrl(url, {
          blockExtensionsPage: true,
          blockDeveloperToolsPages: false,
        });
        expect(hit.matched).toBe(true);
        if (hit.matched) {
          expect(hit.category).toBe('extensions_page');
          expect(hit.sanitizedUrl).not.toContain('?');
        }
      }
    });

    it('matches browser flags and reset pages only when enabled', () => {
      expect(
        matchBrowserTamperUrl('chrome://flags/#debug', {
          blockExtensionsPage: true,
          blockDeveloperToolsPages: false,
        }),
      ).toEqual({ matched: false });

      const hit = matchBrowserTamperUrl('about:config', {
        blockExtensionsPage: false,
        blockDeveloperToolsPages: true,
      });
      expect(hit.matched).toBe(true);
      if (hit.matched) {
        expect(hit.category).toBe('browser_settings');
      }

      expect(
        matchBrowserTamperUrl('https://example.com/extensions', {
          blockExtensionsPage: true,
          blockDeveloperToolsPages: true,
        }),
      ).toEqual({ matched: false });
    });
  });

  describe('generateUninstallLockPolicy', () => {
    it('generates valid offline policy snippets for all 4 browser/OS targets', () => {
      const chromeWin = generateUninstallLockPolicy('chrome_win', 'ext123');
      expect(chromeWin.filename).toBe('focuslayer-chrome-lock.reg');
      expect(chromeWin.content).toContain('Google\\Chrome\\ExtensionSettings\\ext123');
      expect(chromeWin.content).toContain('force_installed');

      const edgeWin = generateUninstallLockPolicy('edge_win', 'edge456');
      expect(edgeWin.filename).toBe('focuslayer-edge-lock.reg');
      expect(edgeWin.content).toContain('Microsoft\\Edge\\ExtensionSettings\\edge456');

      const firefox = generateUninstallLockPolicy('firefox');
      expect(firefox.filename).toBe('policies.json');
      const parsed = JSON.parse(firefox.content) as {
        policies: { ExtensionSettings: Record<string, { locked: boolean }> };
      };
      expect(
        parsed.policies.ExtensionSettings['focuslayer@focuslayer.dev']?.locked,
      ).toBe(true);

      const chromeMac = generateUninstallLockPolicy('chrome_mac', 'mac789');
      expect(chromeMac.filename).toBe('com.google.Chrome.plist');
      expect(chromeMac.content).toContain('<key>mac789</key>');
      expect(chromeMac.content).toContain('<string>force_installed</string>');

      const chromeMacDefault = generateUninstallLockPolicy('chrome_mac');
      expect(chromeMacDefault.content).toContain('<key>YOUR_EXTENSION_ID</key>');
      expect(chromeMacDefault.content).not.toContain('<key><EXTENSION_ID></key>');

      const chromeMacEscaped = generateUninstallLockPolicy('chrome_mac', 'a<b>&c');
      expect(chromeMacEscaped.content).toContain('<key>a&lt;b&gt;&amp;c</key>');
    });
  });
});
