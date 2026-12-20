// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { createAnalyticsEngine } from '../../background/analytics.ts';
import {
  CHALLENGE_GRACE_MS,
  PIN_RECOVERY_SECONDS,
  registerBackgroundMessageRouter,
} from '../../background/router.ts';
import { createFocusScheduler } from '../../background/scheduler.ts';
import { createTimeTracker } from '../../background/timeTracker.ts';
import { createStorageStore } from '../../storage/store.ts';
import { sha256Hex } from '../../utils/crypto.ts';
import { FrictionUnlockModal } from '../FrictionUnlockModal.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

describe('FrictionUnlockModal', () => {
  let store: ReturnType<typeof createStorageStore>;
  let container: HTMLDivElement;
  let root: Root | null = null;
  let unsubRouter: (() => void) | null = null;
  let fixedNow = new Date(2026, 11, 20, 10, 0, 0);

  function mountRouter() {
    unsubRouter = registerBackgroundMessageRouter({
      store,
      analytics: createAnalyticsEngine({ store }),
      scheduler: createFocusScheduler({
        store,
        storageArea: fakeBrowser.storage.local,
      }),
      timeTracker: createTimeTracker({
        store,
        storageArea: fakeBrowser.storage.local,
      }),
      storageArea: fakeBrowser.storage.local,
      now: () => fixedNow,
      broadcastState: async () => {},
    });
  }

  async function flush(ms: number = 25) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, ms));
    });
  }

  function findButton(label: string): HTMLButtonElement {
    const btn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes(label),
    );
    if (!btn) {
      throw new Error(`Button containing "${label}" not found`);
    }
    return btn;
  }

  async function setInputValue(
    el: HTMLInputElement | HTMLTextAreaElement,
    value: string,
  ) {
    const proto =
      el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      setter?.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }

  beforeEach(async () => {
    fakeBrowser.reset();
    fixedNow = new Date(2026, 11, 20, 10, 0, 0);
    store = createStorageStore(fakeBrowser.storage.local);
    await store.initializeStorage(fixedNow);
    mountRouter();

    container = document.createElement('div');
    document.body.innerHTML = '';
    document.body.appendChild(container);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount();
      });
      root = null;
    }
    unsubRouter?.();
    unsubRouter = null;
    vi.restoreAllMocks();
  });

  it('rejects wrong PIN with alert and unlocks on valid SHA-256 PIN', async () => {
    const pinHash = await sha256Hex('2580');
    const settings = await store.getSettings();
    await store.saveSettings({
      ...settings,
      frictionLock: {
        pinHash,
        cooldownSeconds: 0,
        phraseLockEnabled: false,
        unlockedUntil: null,
      },
    });
    const onUnlocked = vi.fn();

    await act(async () => {
      root = createRoot(container);
      root.render(
        <FrictionUnlockModal
          open
          frictionLock={{
            pinHash,
            cooldownSeconds: 0,
            phraseLockEnabled: false,
            unlockedUntil: null,
          }}
          actionLabel="Pause FocusLayer"
          now={() => fixedNow}
          onUnlocked={onUnlocked}
          onClose={() => {}}
        />,
      );
    });

    const pinInput = container.querySelector('input[name="pin"]') as HTMLInputElement;
    await setInputValue(pinInput, '0000');
    await act(async () => {
      findButton('Unlock').click();
    });
    await flush();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'Incorrect PIN',
    );
    expect(onUnlocked).not.toHaveBeenCalled();

    await setInputValue(pinInput, '2580');
    await act(async () => {
      findButton('Unlock').click();
    });
    await flush();
    expect(onUnlocked).toHaveBeenCalledTimes(1);
  });

  it('enforces 60-second cool-down countdown before enabling Unlock', async () => {
    const lockConfig = {
      pinHash: null,
      cooldownSeconds: 60,
      phraseLockEnabled: false,
      unlockedUntil: null,
    };
    const settings = await store.getSettings();
    await store.saveSettings({ ...settings, frictionLock: lockConfig });
    const onUnlocked = vi.fn();

    await act(async () => {
      root = createRoot(container);
      root.render(
        <FrictionUnlockModal
          open
          frictionLock={lockConfig}
          now={() => fixedNow}
          onUnlocked={onUnlocked}
          onClose={() => {}}
        />,
      );
    });
    await flush();

    const unlockBtn = findButton('Unlock');
    expect(unlockBtn.disabled).toBe(true);
    expect(
      container.querySelector('[data-fl-cooldown-timer]')?.textContent,
    ).toBe('01:00');

    // Advance controlled clock past 60 seconds and allow interval tick to observe
    fixedNow = new Date(fixedNow.getTime() + 60_000);
    await flush(320);

    expect(findButton('Unlock').disabled).toBe(false);
    await act(async () => {
      findButton('Unlock').click();
    });
    await flush();
    expect(onUnlocked).toHaveBeenCalledTimes(1);
  });

  it('blocks paste in 40-char phrase mode, highlights matches, and unlocks on exact phrase', async () => {
    const lockConfig = {
      pinHash: null,
      cooldownSeconds: 0,
      phraseLockEnabled: true,
      unlockedUntil: null,
    };
    const settings = await store.getSettings();
    await store.saveSettings({ ...settings, frictionLock: lockConfig });
    const onUnlocked = vi.fn();

    await act(async () => {
      root = createRoot(container);
      root.render(
        <FrictionUnlockModal
          open
          frictionLock={lockConfig}
          now={() => fixedNow}
          onUnlocked={onUnlocked}
          onClose={() => {}}
        />,
      );
    });
    await flush();

    const phraseEl = container.querySelector('[data-fl-target-phrase]')!;
    const targetPhrase = phraseEl.textContent ?? '';
    expect(targetPhrase).toHaveLength(40);

    const textarea = container.querySelector(
      'textarea[name="phrase"]',
    ) as HTMLTextAreaElement;

    // Paste event must be prevented with blocked notice
    let pastePrevented = false;
    await act(async () => {
      const pasteEvent = new Event('paste', {
        bubbles: true,
        cancelable: true,
      });
      textarea.dispatchEvent(pasteEvent);
      pastePrevented = pasteEvent.defaultPrevented;
    });
    expect(pastePrevented).toBe(true);
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      'Paste blocked',
    );

    // Partial match highlights matched prefix
    await setInputValue(textarea, targetPhrase.slice(0, 5));
    expect(
      phraseEl.querySelectorAll('span[data-state="match"]'),
    ).toHaveLength(5);
    expect(findButton('Unlock').disabled).toBe(true);

    // Exact 40-char phrase unlocks
    await setInputValue(textarea, targetPhrase);
    expect(findButton('Unlock').disabled).toBe(false);
    await act(async () => {
      findButton('Unlock').click();
    });
    await flush();
    expect(onUnlocked).toHaveBeenCalledTimes(1);
  });

  it('completes Forgot-PIN 60-second recovery flow and clears pinHash', async () => {
    const pinHash = await sha256Hex('1122');
    const lockConfig = {
      pinHash,
      cooldownSeconds: 0,
      phraseLockEnabled: false,
      unlockedUntil: null,
    };
    const settings = await store.getSettings();
    await store.saveSettings({ ...settings, frictionLock: lockConfig });
    const onUnlocked = vi.fn();

    await act(async () => {
      root = createRoot(container);
      root.render(
        <FrictionUnlockModal
          open
          frictionLock={lockConfig}
          now={() => fixedNow}
          onUnlocked={onUnlocked}
          onClose={() => {}}
        />,
      );
    });

    await act(async () => {
      findButton('Forgot PIN?').click();
    });
    await flush();

    expect(findButton('Reset PIN & Unlock').disabled).toBe(true);
    fixedNow = new Date(fixedNow.getTime() + PIN_RECOVERY_SECONDS * 1000);
    await flush(320);

    expect(findButton('Reset PIN & Unlock').disabled).toBe(false);
    await act(async () => {
      findButton('Reset PIN & Unlock').click();
    });
    await flush();

    expect(onUnlocked).toHaveBeenCalledTimes(1);
    const after = await store.getSettings();
    expect(after.frictionLock.pinHash).toBeNull();
  });

  it('ignores stale out-of-order START_FRICTION_CHALLENGE responses when switching tabs quickly', async () => {
    const lockConfig = {
      pinHash: null,
      cooldownSeconds: 60,
      phraseLockEnabled: true,
      unlockedUntil: null,
    };
    const settings = await store.getSettings();
    await store.saveSettings({ ...settings, frictionLock: lockConfig });
    const onUnlocked = vi.fn();

    let resolveStaleCooldown!: (val: unknown) => void;
    const origSendMessage = fakeBrowser.runtime.sendMessage.bind(
      fakeBrowser.runtime,
    );
    const sendSpy = vi
      .spyOn(fakeBrowser.runtime, 'sendMessage')
      .mockImplementation((async (message: unknown) => {
        const msg = message as {
          type?: string;
          payload?: { method?: string };
        };
        if (
          msg?.type === 'START_FRICTION_CHALLENGE' &&
          msg.payload?.method === 'COOLDOWN'
        ) {
          return new Promise<unknown>((resolve) => {
            resolveStaleCooldown = resolve;
          });
        }
        return origSendMessage(message);
      }) as typeof fakeBrowser.runtime.sendMessage);

    await act(async () => {
      root = createRoot(container);
      root.render(
        <FrictionUnlockModal
          open
          frictionLock={lockConfig}
          now={() => fixedNow}
          onUnlocked={onUnlocked}
          onClose={() => {}}
        />,
      );
    });

    // Immediately switch to 40-Char Phrase while COOLDOWN request is still in-flight
    await act(async () => {
      findButton('40-Char Phrase').click();
    });
    await flush();

    const phraseEl = container.querySelector('[data-fl-target-phrase]')!;
    const targetPhrase = phraseEl.textContent ?? '';
    expect(targetPhrase).toHaveLength(40);

    // Now resolve the stale COOLDOWN response with phrase: null
    await act(async () => {
      resolveStaleCooldown({
        ok: true,
        data: {
          challengeId: 'stale-cooldown-id',
          method: 'COOLDOWN',
          phrase: null,
          readyAt: fixedNow.getTime() + 60_000,
          expiresAt: fixedNow.getTime() + 60_000 + CHALLENGE_GRACE_MS,
        },
      });
    });
    await flush();

    // Phrase must remain intact and still unlock
    expect(
      container.querySelector('[data-fl-target-phrase]')?.textContent,
    ).toBe(targetPhrase);

    const textarea = container.querySelector(
      'textarea[name="phrase"]',
    ) as HTMLTextAreaElement;
    await setInputValue(textarea, targetPhrase);
    await act(async () => {
      findButton('Unlock').click();
    });
    await flush();
    expect(onUnlocked).toHaveBeenCalledTimes(1);
    sendSpy.mockRestore();
  });

  it('disables Unlock on expired COOLDOWN timer and allows restarting a fresh challenge', async () => {
    const lockConfig = {
      pinHash: null,
      cooldownSeconds: 60,
      phraseLockEnabled: false,
      unlockedUntil: null,
    };
    const settings = await store.getSettings();
    await store.saveSettings({ ...settings, frictionLock: lockConfig });
    const onUnlocked = vi.fn();

    await act(async () => {
      root = createRoot(container);
      root.render(
        <FrictionUnlockModal
          open
          frictionLock={lockConfig}
          now={() => fixedNow}
          onUnlocked={onUnlocked}
          onClose={() => {}}
        />,
      );
    });
    await flush();

    // Advance past readyAt (60s) + grace window (5m) + 1s
    fixedNow = new Date(
      fixedNow.getTime() + 60_000 + CHALLENGE_GRACE_MS + 1000,
    );
    await flush(320);

    expect(container.textContent).toContain('Cool-down expired');
    expect(findButton('Unlock').disabled).toBe(true);

    // Clicking Restart Timer creates a fresh 01:00 cooldown challenge
    await act(async () => {
      findButton('Restart Timer').click();
    });
    await flush();
    expect(
      container.querySelector('[data-fl-cooldown-timer]')?.textContent,
    ).toBe('01:00');
    expect(findButton('Unlock').disabled).toBe(true);
    expect(container.textContent).not.toContain('Cool-down expired');
  });
});
