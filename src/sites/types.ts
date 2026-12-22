import type {
  ContentType,
  EffectiveState,
  PlatformId,
} from '../types/index.ts';
import type { PlaceholderOptions } from '../engine/placeholder.ts';

export interface BlockedRouteRule {
  readonly ruleKey: string;
  readonly pattern: RegExp;
  readonly defaultTarget: string;
  readonly contentType?: ContentType;
  readonly resolveTarget?: (currentUrl: URL, state: EffectiveState) => string;
}

export interface DomRuleTarget {
  readonly ruleKey: string;
  readonly selector: string;
  readonly usePlaceholder?: boolean;
  readonly placeholderLabel?: string;
  readonly collapsedHeightPx?: number;
  readonly contentType: ContentType;
  readonly containsMedia?: boolean;
}

export interface SiteProcessorContext {
  readonly platform: PlatformId;
  readonly doc: Document;
  readonly win: Window;
  readonly roots: readonly Element[];
  readonly isFullScan: boolean;
  readonly state: EffectiveState;
  readonly collapseElement: (
    el: HTMLElement,
    options: Omit<PlaceholderOptions, 'mediaGuard'>,
  ) => boolean;
  readonly silenceMedia: (root: ParentNode) => number;
  readonly isMediaUserAllowed: (media: HTMLMediaElement) => boolean;
  readonly markCounted: (el: Element, ruleKey: string) => boolean;
  readonly recordHidden: (contentType: ContentType, count?: number) => void;
}

export interface SiteAdapter {
  readonly platform: PlatformId;
  readonly hostnames: readonly string[];
  readonly containerSelectors: readonly string[];
  readonly staticCss: string;
  readonly blockedRoutes: readonly BlockedRouteRule[];
  readonly domTargets: readonly DomRuleTarget[];
  syncRoute?(context: { doc: Document; win: Window }): void;
  onStateApplied?(context: {
    doc: Document;
    win: Window;
    state: EffectiveState;
  }): void;
  onRuleDisabled?(context: {
    doc: Document;
    ruleKey: string;
    releaseMedia?: (root: ParentNode) => number;
  }): void;
  onCleanup?(context: { doc: Document }): void;
  processDom?(context: SiteProcessorContext): void;
}
