import { PLACEHOLDER_BANNER_ATTR } from './placeholder.ts';

export type DomProcessor = (
  roots: readonly Element[],
  context: { isFullScan: boolean },
) => void | Promise<void>;

export interface ScopedObserverOptions {
  containerSelectors: readonly string[];
  doc?: Document;
  throttleMs?: number;
  chunkBudgetMs?: number;
  onMutationBatch?: () => void;
}

interface SchedulerLike {
  yield?: () => Promise<void>;
}

/**
 * Yields control back to the browser main thread using `scheduler.yield()`
 * when supported, falling back to `setTimeout(..., 0)` (Safari / older engines).
 */
export async function yieldToMain(): Promise<void> {
  const scheduler = (globalThis as { scheduler?: SchedulerLike }).scheduler;
  if (typeof scheduler?.yield === 'function') {
    await scheduler.yield();
    return;
  }
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

function isInternalElement(node: Node): boolean {
  if (node.nodeType !== 1) return false;
  const el = node as Element;
  if (el.getAttribute(PLACEHOLDER_BANNER_ATTR) === 'true') return true;
  if (el.tagName === 'STYLE' && el.id.startsWith('focuslayer-')) return true;
  if (el.tagName.toLowerCase().startsWith('focuslayer-')) return true;
  return false;
}

function isElementHidden(el: Element): boolean {
  return el.closest('[hidden]') !== null;
}

function pruneDescendants(nodes: Set<Element>): Element[] {
  const result: Element[] = [];
  for (const node of nodes) {
    if (!node.isConnected) continue;
    let hasQueuedAncestor = false;
    let parent = node.parentElement;
    while (parent) {
      if (nodes.has(parent)) {
        hasQueuedAncestor = true;
        break;
      }
      parent = parent.parentElement;
    }
    if (!hasQueuedAncestor) {
      result.push(node);
    }
  }
  return result;
}

/**
 * Throttled, batched `MutationObserver` that scopes itself to platform feed
 * containers (falling back to `document.body`) and yields across long batches
 * to prevent layout thrashing and main-thread jank.
 */
export function createScopedObserver(options: ScopedObserverOptions) {
  const doc = options.doc ?? document;
  const throttleMs = options.throttleMs ?? 50;
  const chunkBudgetMs = options.chunkBudgetMs ?? 50;

  const processors = new Map<string, DomProcessor>();
  const pendingNodes = new Set<Element>();

  let observer: MutationObserver | null = null;
  let observedTarget: Element | null = null;
  let isFallbackBody = false;
  let running = false;
  let waitingForBody = false;
  let needsFullScan = false;
  let flushing = false;
  let timerId: ReturnType<typeof setTimeout> | null = null;
  let rafId: number | null = null;

  function resolveTarget(): { target: Element | null; isFallback: boolean } {
    for (const selector of options.containerSelectors) {
      if (!selector.trim()) continue;
      try {
        const matches = doc.querySelectorAll(selector);
        for (const match of matches) {
          if (!isElementHidden(match)) {
            return { target: match, isFallback: false };
          }
        }
      } catch {
        // Ignore invalid selector cleanly.
      }
    }
    return { target: doc.body, isFallback: true };
  }

  function clearScheduledFlush(): void {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  async function runFlush(): Promise<void> {
    if (!running || flushing) return;
    flushing = true;

    try {
      while (running && (needsFullScan || pendingNodes.size > 0)) {
        // Opportunistically upgrade off fallback document.body once SPA mounts.
        if (isFallbackBody) {
          const next = resolveTarget();
          if (!next.isFallback && next.target) {
            attachObserver(next.target, false);
          }
        }

        const isFullScan = needsFullScan;
        needsFullScan = false;

        let roots: Element[];
        if (isFullScan) {
          pendingNodes.clear();
          const scanRoot = doc.body ?? doc.documentElement;
          roots = scanRoot ? [scanRoot] : [];
        } else {
          roots = pruneDescendants(pendingNodes);
          pendingNodes.clear();
        }

        options.onMutationBatch?.();

        if (roots.length === 0 || processors.size === 0) {
          continue;
        }

        let deadline = performance.now() + chunkBudgetMs;
        for (const processor of processors.values()) {
          if (!running) break;
          try {
            await processor(roots, { isFullScan });
          } catch (err) {
            console.error('[FocusLayer] DOM processor failed:', err);
          }
          if (performance.now() >= deadline) {
            await yieldToMain();
            deadline = performance.now() + chunkBudgetMs;
          }
        }
      }
    } finally {
      flushing = false;
    }
  }

  function scheduleFlush(): void {
    if (!running || timerId !== null || rafId !== null) return;

    timerId = setTimeout(() => {
      timerId = null;
      if (!running) return;

      if (
        doc.visibilityState !== 'hidden' &&
        typeof requestAnimationFrame === 'function'
      ) {
        rafId = requestAnimationFrame(() => {
          rafId = null;
          void runFlush();
        });
      } else {
        void runFlush();
      }
    }, throttleMs);
  }

  function handleMutations(records: MutationRecord[]): void {
    let sawRelevantNode = false;

    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1 || isInternalElement(node)) continue;
        pendingNodes.add(node as Element);
        sawRelevantNode = true;
      }
    }

    if (sawRelevantNode) {
      scheduleFlush();
    }
  }

  function attachObserver(target: Element, isFallback: boolean): void {
    if (observer && observedTarget === target) return;

    observer?.disconnect();
    observer = new MutationObserver(handleMutations);
    observer.observe(target, { childList: true, subtree: true });
    observedTarget = target;
    isFallbackBody = isFallback;
  }

  const handleDomContentLoaded = (): void => {
    waitingForBody = false;
    if (!running) return;
    const { target, isFallback } = resolveTarget();
    if (target) {
      attachObserver(target, isFallback);
      needsFullScan = true;
      scheduleFlush();
    }
  };

  function registerProcessor(id: string, processor: DomProcessor): () => void {
    processors.set(id, processor);
    return () => {
      processors.delete(id);
    };
  }

  function unregisterProcessor(id: string): void {
    processors.delete(id);
  }

  function start(): void {
    if (running) return;
    running = true;

    const { target, isFallback } = resolveTarget();
    if (target) {
      attachObserver(target, isFallback);
    } else if (!waitingForBody) {
      waitingForBody = true;
      doc.addEventListener('DOMContentLoaded', handleDomContentLoaded, {
        once: true,
      });
    }
  }

  function rescope(): boolean {
    if (!running) return false;
    const { target, isFallback } = resolveTarget();
    if (!target || observedTarget === target) return false;

    if (
      !isFallbackBody &&
      observedTarget?.isConnected &&
      !isElementHidden(observedTarget) &&
      isFallback
    ) {
      return false;
    }

    attachObserver(target, isFallback);
    needsFullScan = true;
    scheduleFlush();
    return true;
  }

  function triggerFullScan(): void {
    needsFullScan = true;
    if (running) {
      scheduleFlush();
    }
  }

  function stop(): void {
    if (!running) return;
    running = false;
    clearScheduledFlush();
    if (waitingForBody) {
      doc.removeEventListener('DOMContentLoaded', handleDomContentLoaded);
      waitingForBody = false;
    }
    observer?.disconnect();
    observer = null;
    observedTarget = null;
    isFallbackBody = false;
    pendingNodes.clear();
    needsFullScan = false;
  }

  return {
    registerProcessor,
    unregisterProcessor,
    start,
    stop,
    rescope,
    triggerFullScan,
    getObservedTarget: () => observedTarget,
    isRunning: () => running,
  };
}

export type ScopedObserver = ReturnType<typeof createScopedObserver>;
