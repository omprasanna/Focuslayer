export const TAMPER_TARGET_CATEGORIES = [
  'extensions_page',
  'browser_settings',
] as const;
export type TamperTargetCategory = (typeof TAMPER_TARGET_CATEGORIES)[number];

export type TamperUrlMatch =
  | { matched: false }
  | {
      matched: true;
      category: TamperTargetCategory;
      targetLabel: string;
      sanitizedUrl: string;
    };

export interface TamperMatchOptions {
  blockExtensionsPage: boolean;
  blockDeveloperToolsPages: boolean;
}

const EXTENSIONS_PAGE_PREFIXES: readonly string[] = [
  'chrome://extensions',
  'edge://extensions',
  'brave://extensions',
  'opera://extensions',
  'vivaldi://extensions',
  'about:addons',
];

const BROWSER_SETTINGS_PREFIXES: readonly string[] = [
  'chrome://flags',
  'edge://flags',
  'brave://flags',
  'chrome://settings/reset',
  'chrome://settings/clearbrowserdata',
  'edge://settings/reset',
  'about:config',
  'about:profiles',
  'about:debugging',
];

function stripQueryAndHash(urlStr: string): string {
  const idx = urlStr.search(/[?#]/);
  return (idx >= 0 ? urlStr.slice(0, idx) : urlStr).trim().replace(/\/+$/, '');
}

/**
 * Checks whether a browser navigation URL points to an extensions management
 * page or sensitive browser reset/flags page that should be guarded against
 * tampering.
 */
export function matchBrowserTamperUrl(
  urlStr: string,
  options: TamperMatchOptions,
): TamperUrlMatch {
  const trimmed = urlStr.trim();
  if (!trimmed) return { matched: false };
  const lowered = trimmed.toLowerCase();
  const sanitized = stripQueryAndHash(trimmed);

  if (options.blockExtensionsPage) {
    for (const prefix of EXTENSIONS_PAGE_PREFIXES) {
      if (
        lowered === prefix ||
        lowered.startsWith(`${prefix}/`) ||
        lowered.startsWith(`${prefix}?`) ||
        lowered.startsWith(`${prefix}#`)
      ) {
        return {
          matched: true,
          category: 'extensions_page',
          targetLabel: 'Browser Extensions Page',
          sanitizedUrl: sanitized.slice(0, 200),
        };
      }
    }
  }

  if (options.blockDeveloperToolsPages) {
    for (const prefix of BROWSER_SETTINGS_PREFIXES) {
      if (
        lowered === prefix ||
        lowered.startsWith(`${prefix}/`) ||
        lowered.startsWith(`${prefix}?`) ||
        lowered.startsWith(`${prefix}#`)
      ) {
        return {
          matched: true,
          category: 'browser_settings',
          targetLabel: 'Browser Settings / Flags',
          sanitizedUrl: sanitized.slice(0, 200),
        };
      }
    }
  }

  return { matched: false };
}

export type PolicyTargetBrowser =
  | 'chrome_win'
  | 'edge_win'
  | 'firefox'
  | 'chrome_mac';

export interface GeneratedPolicyArtifact {
  browser: PolicyTargetBrowser;
  filename: string;
  content: string;
  instructions: string;
}

const FIREFOX_EXTENSION_ID = 'focuslayer@focuslayer.dev';

/**
 * Generates an offline OS/Enterprise policy file that prevents removal or
 * disabling of FocusLayer at the browser policy level. Purely local template
 * generation — never executes system changes or sends data externally.
 */
function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function generateUninstallLockPolicy(
  browserTarget: PolicyTargetBrowser,
  extensionId: string = '<EXTENSION_ID>',
): GeneratedPolicyArtifact {
  const cleanId = extensionId.trim() || '<EXTENSION_ID>';

  if (browserTarget === 'chrome_win') {
    return {
      browser: browserTarget,
      filename: 'focuslayer-chrome-lock.reg',
      content: [
        'Windows Registry Editor Version 5.00',
        '',
        '; FocusLayer Uninstall Prevention Policy for Google Chrome (Windows)',
        '; To revert: delete the registry key below as Administrator, then restart Chrome.',
        '',
        `[HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Google\\Chrome\\ExtensionSettings\\${cleanId}]`,
        '"installation_mode"="force_installed"',
        '"update_url"="https://clients2.google.com/service/update2/crx"',
        '',
      ].join('\r\n'),
      instructions:
        'Save as .reg, replace <EXTENSION_ID> if using an unpacked/store build, run as Administrator, and restart Chrome. To revert, delete the key in regedit.',
    };
  }

  if (browserTarget === 'edge_win') {
    return {
      browser: browserTarget,
      filename: 'focuslayer-edge-lock.reg',
      content: [
        'Windows Registry Editor Version 5.00',
        '',
        '; FocusLayer Uninstall Prevention Policy for Microsoft Edge (Windows)',
        '; To revert: delete the registry key below as Administrator, then restart Edge.',
        '',
        `[HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Microsoft\\Edge\\ExtensionSettings\\${cleanId}]`,
        '"installation_mode"="force_installed"',
        '"update_url"="https://edge.microsoft.com/extensionwebstorebase/v1/crx"',
        '',
      ].join('\r\n'),
      instructions:
        'Save as .reg, run as Administrator, and restart Edge. To revert, delete the key in regedit and restart Edge.',
    };
  }

  if (browserTarget === 'firefox') {
    return {
      browser: browserTarget,
      filename: 'policies.json',
      content: JSON.stringify(
        {
          policies: {
            ExtensionSettings: {
              [FIREFOX_EXTENSION_ID]: {
                installation_mode: 'normal_installed',
                locked: true,
              },
            },
          },
        },
        null,
        2,
      ),
      instructions:
        'Place inside Firefox’s distribution/policies.json folder (requires admin rights) and restart Firefox. To revert, remove the entry and restart Firefox.',
    };
  }

  const macExtensionKey =
    cleanId === '<EXTENSION_ID>' ? 'YOUR_EXTENSION_ID' : escapeXml(cleanId);

  return {
    browser: browserTarget,
    filename: 'com.google.Chrome.plist',
    content: [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
      '<plist version="1.0">',
      '<dict>',
      '  <key>ExtensionSettings</key>',
      '  <dict>',
      `    <key>${macExtensionKey}</key>`,
      '    <dict>',
      '      <key>installation_mode</key>',
      '      <string>force_installed</string>',
      '      <key>update_url</key>',
      '      <string>https://clients2.google.com/service/update2/crx</string>',
      '    </dict>',
      '  </dict>',
      '</dict>',
      '</plist>',
      '',
    ].join('\n'),
    instructions:
      'Deploy to /Library/Managed Preferences/com.google.Chrome.plist (or via MDM) and restart Chrome. To revert, remove the plist file.',
  };
}
