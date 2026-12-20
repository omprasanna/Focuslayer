import { defineContentScript } from 'wxt/utils/define-content-script';
import { createContentEngine } from '../../src/engine/controller.ts';
import { resolveSiteAdapter } from '../../src/sites/index.ts';
import { SUPPORTED_HOST_PATTERNS } from '../../src/types/storage.ts';

export default defineContentScript({
  matches: [...SUPPORTED_HOST_PATTERNS],
  runAt: 'document_start',
  main(ctx) {
    const adapter = resolveSiteAdapter(window.location.hostname);
    if (!adapter) return;

    const engine = createContentEngine({ adapter });
    void engine.start();

    ctx.addEventListener(window, 'wxt:locationchange', () => {
      engine.handleLocationChange();
    });

    ctx.onInvalidated(() => {
      engine.destroy();
    });
  },
});
