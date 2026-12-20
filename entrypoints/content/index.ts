import { defineContentScript } from 'wxt/utils/define-content-script';
import { SUPPORTED_HOST_PATTERNS } from '../../src/types/storage.ts';

export default defineContentScript({
  matches: [...SUPPORTED_HOST_PATTERNS],
  runAt: 'document_start',
  main() {
    // Content engine bootstrap (CSS class injection, MutationObservers,
    // auto-pause media handler, and SPA route redirects) will live here.
  },
});
