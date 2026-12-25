import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'wxt';
import { SUPPORTED_HOST_PATTERNS } from './src/types/storage.ts';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifestVersion: 3,
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  manifest: ({ browser }) => ({
    name: 'FocusLayer',
    description:
      'Local-first, cross-browser distraction blocker for YouTube, Facebook, Instagram, X, Reddit, LinkedIn, and TikTok Web.',
    incognito: 'spanning',
    permissions: [
      'storage',
      'tabs',
      'alarms',
      'declarativeNetRequest',
      'webRequest',
    ],
    host_permissions: [...SUPPORTED_HOST_PATTERNS, '<all_urls>'],
    web_accessible_resources: [
      {
        resources: ['blocked.html'],
        matches: ['<all_urls>'],
      },
    ],
    ...(browser === 'firefox'
      ? {
          browser_specific_settings: {
            gecko: {
              id: 'focuslayer@focuslayer.dev',
              strict_min_version: '109.0',
              data_collection_permissions: {
                required: ['none'],
              },
            },
          },
        }
      : {}),
  }),
});
