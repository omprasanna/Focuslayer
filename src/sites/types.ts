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
  readonly roots: readonly Element[];
  readonly isFullScan: boolean;
  readonly state: EffectiveState;
  readonly collapseElement: (
    el: HTMLElement,
    options: Omit<PlaceholderOptions, 'mediaGuard'>,
  ) => boolean;
  readonly silenceMedia: (root: ParentNode) => number;
  readonly recordHidden: (contentType: ContentType, count?: number) => void;
}

export interface SiteAdapter {
  readonly platform: PlatformId;
  readonly hostnames: readonly string[];
  readonly containerSelectors: readonly string[];
  readonly staticCss: string;
  readonly blockedRoutes: readonly BlockedRouteRule[];
  readonly domTargets: readonly DomRuleTarget[];
  processDom?(context: SiteProcessorContext): void;
}
