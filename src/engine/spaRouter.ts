import type { BlockedRouteRule } from '../sites/types.ts';
import { resolveRuleValue } from '../storage/switchRegistry.ts';
import type { ContentType, EffectiveState, PlatformId } from '../types/index.ts';

export interface BlockedRedirectEvent {
  type: 'BLOCKED_REDIRECT';
  platform: PlatformId;
  ruleKey: string;
  fromUrl: string;
  toUrl: string;
  contentType: ContentType;
  timestamp: string;
}

export interface SpaRouterOptions {
  platform: PlatformId;
  routes: readonly BlockedRouteRule[];
  win?: Window;
  redirectDedupeMs?: number;
  navigate?: (targetUrl: string) => void;
  onBlockedRedirect?: (event: BlockedRedirectEvent) => void;
}

interface NavigationApiLike {
  addEventListener(type: string, listener: EventListener): void;
  removeEventListener(type: string, listener: EventListener): void;
}

function getNavigationApi(win: Window): NavigationApiLike | undefined {
  const nav = (win as unknown as { navigation?: NavigationApiLike }).navigation;
  if (
    nav &&
    typeof nav.addEventListener === 'function' &&
    typeof nav.removeEventListener === 'function'
  ) {
    return nav;
  }
  return undefined;
}

/**
 * Intercepts full loads and SPA navigations (`pushState`, `replaceState`,
 * `popstate`, `hashchange`, and Navigation API `navigate` events) to blocked
 * routes, redirects to the configured landing feed without loops, and emits a
 * `BLOCKED_REDIRECT` event.
 */
export function createSpaRouter(options: SpaRouterOptions) {
  const { platform, routes } = options;
  const win = options.win ?? window;
  const redirectDedupeMs = options.redirectDedupeMs ?? 1500;
  const navigate =
    options.navigate ?? ((targetUrl: string) => win.location.replace(targetUrl));

  let currentState: EffectiveState | null = null;
  let running = false;
  let redirecting = false;
  let lastRedirect: { fromUrl: string; at: number } | null = null;
  let origPushState: History['pushState'] | null = null;
  let origReplaceState: History['replaceState'] | null = null;
  let navApi: NavigationApiLike | null = null;

  function findBlockedRoute(pathname: string): BlockedRouteRule | undefined {
    if (!currentState) return undefined;
    for (const route of routes) {
      if (resolveRuleValue(currentState.rules, platform, route.ruleKey)) {
        route.pattern.lastIndex = 0;
        if (route.pattern.test(pathname)) {
          return route;
        }
      }
    }
    return undefined;
  }

  function evaluateUrl(
    rawUrl: string,
    evalOptions?: { onBeforeNavigate?: () => void },
  ): boolean {
    if (!currentState || redirecting) return false;

    let currentUrl: URL;
    try {
      currentUrl = new URL(rawUrl, win.location.href);
    } catch {
      return false;
    }

    const matchedRoute = findBlockedRoute(currentUrl.pathname);
    if (!matchedRoute) {
      lastRedirect = null;
      return false;
    }

    const configuredTarget = matchedRoute.resolveTarget
      ? matchedRoute.resolveTarget(currentUrl, currentState)
      : (currentState.defaultRedirects[platform] ?? matchedRoute.defaultTarget);

    let targetUrl: URL;
    try {
      targetUrl = new URL(configuredTarget, currentUrl.origin);
    } catch {
      return false;
    }

    // Security & loop guards: same-origin only, never redirect to current URL
    // or another blocked route.
    if (targetUrl.origin !== currentUrl.origin) return false;
    if (targetUrl.href === currentUrl.href) return false;
    if (findBlockedRoute(targetUrl.pathname) !== undefined) {
      return false;
    }

    const now = Date.now();
    if (
      lastRedirect &&
      lastRedirect.fromUrl === currentUrl.href &&
      now - lastRedirect.at < redirectDedupeMs
    ) {
      return false;
    }

    lastRedirect = { fromUrl: currentUrl.href, at: now };
    redirecting = true;
    try {
      evalOptions?.onBeforeNavigate?.();
      options.onBlockedRedirect?.({
        type: 'BLOCKED_REDIRECT',
        platform,
        ruleKey: matchedRoute.ruleKey,
        fromUrl: currentUrl.href,
        toUrl: targetUrl.href,
        contentType: matchedRoute.contentType ?? 'redirect',
        timestamp: new Date(now).toISOString(),
      });
      navigate(targetUrl.href);
    } finally {
      redirecting = false;
    }

    return true;
  }

  function checkCurrentRoute(): boolean {
    return evaluateUrl(win.location.href);
  }

  const handleHistoryChange = (): void => {
    checkCurrentRoute();
  };

  const handleNavigateEvent = (event: Event): void => {
    const dest = (event as { destination?: { url?: string } }).destination;
    if (typeof dest?.url === 'string') {
      evaluateUrl(dest.url, {
        onBeforeNavigate: () => {
          if (event.cancelable) {
            event.preventDefault();
          }
        },
      });
    }
  };

  function wrapHistoryMethods(): void {
    const history = win.history;
    if (!history) return;

    if (!origPushState) {
      origPushState = history.pushState;
      history.pushState = function patchedPushState(
        data: unknown,
        unused: string,
        url?: string | URL | null,
      ): void {
        origPushState?.call(history, data, unused, url);
        if (url !== undefined && url !== null) {
          evaluateUrl(String(url));
        } else {
          checkCurrentRoute();
        }
      };
    }

    if (!origReplaceState) {
      origReplaceState = history.replaceState;
      history.replaceState = function patchedReplaceState(
        data: unknown,
        unused: string,
        url?: string | URL | null,
      ): void {
        origReplaceState?.call(history, data, unused, url);
        if (url !== undefined && url !== null) {
          evaluateUrl(String(url));
        } else {
          checkCurrentRoute();
        }
      };
    }
  }

  function restoreHistoryMethods(): void {
    if (origPushState) {
      win.history.pushState = origPushState;
      origPushState = null;
    }
    if (origReplaceState) {
      win.history.replaceState = origReplaceState;
      origReplaceState = null;
    }
  }

  function updateState(nextState: EffectiveState): boolean {
    currentState = nextState;
    return checkCurrentRoute();
  }

  function start(): void {
    if (running) return;
    running = true;

    wrapHistoryMethods();
    win.addEventListener('popstate', handleHistoryChange);
    win.addEventListener('hashchange', handleHistoryChange);

    const detectedNav = getNavigationApi(win);
    if (detectedNav) {
      navApi = detectedNav;
      navApi.addEventListener('navigate', handleNavigateEvent);
    }

    checkCurrentRoute();
  }

  function stop(): void {
    if (!running) return;
    running = false;
    lastRedirect = null;
    restoreHistoryMethods();
    win.removeEventListener('popstate', handleHistoryChange);
    win.removeEventListener('hashchange', handleHistoryChange);
    if (navApi) {
      navApi.removeEventListener('navigate', handleNavigateEvent);
      navApi = null;
    }
  }

  return {
    start,
    stop,
    updateState,
    checkCurrentRoute,
    evaluateUrl,
    isRunning: () => running,
  };
}

export type SpaRouter = ReturnType<typeof createSpaRouter>;
