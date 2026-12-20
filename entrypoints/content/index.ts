import { defineContentScript } from 'wxt/utils/define-content-script';
import '../../src/styles/content-overlay.css';
import { createContentEngine } from '../../src/engine/controller.ts';
import { resolveSiteAdapter } from '../../src/sites/index.ts';
import { SUPPORTED_HOST_PATTERNS } from '../../src/types/storage.ts';

export default defineContentScript({
  matches: [...SUPPORTED_HOST_PATTERNS],
  runAt: 'document_start',
  cssInjectionMode: 'ui',
  main(ctx) {
    const adapter = resolveSiteAdapter(window.location.hostname);
    if (!adapter) return;

    const engine = createContentEngine({ adapter, ctx });
    void engine.start();

    ctx.addEventListener(window, 'wxt:locationchange', () => {
      engine.handleLocationChange();
    });

    ctx.onInvalidated(() => {
      engine.destroy();
    });
  },
});
