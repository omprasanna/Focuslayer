import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ChevronDown, RotateCcw, Search } from 'lucide-react';
import { Switch } from '../../../src/components/Switch.tsx';
import {
  GLOBAL_SWITCHES,
  PLATFORM_SWITCHES,
  SWITCH_REGISTRY,
} from '../../../src/storage/switchRegistry.ts';
import {
  PLATFORM_IDS,
  SWITCH_CATEGORIES,
  type ContextProfile,
  type PlatformId,
  type SwitchDefinition,
  type VisualModifierKey,
} from '../../../src/types/index.ts';
import {
  CATEGORY_LABELS,
  DEFAULT_LANDING_OPTIONS,
  PLATFORM_DISPLAY_NAMES,
} from '../tabs.ts';

type FilterScope = 'all' | 'visual' | PlatformId;

export interface ControlsTabProps {
  profile: ContextProfile;
  isProfileActive: boolean;
  activeProfileName: string;
  onEditActiveProfile: () => void;
  onActivateProfile: (profileId: string) => Promise<void>;
  onToggleRule: (
    profileId: string,
    platform: PlatformId,
    ruleKey: string,
    enabled: boolean,
  ) => Promise<void>;
  onToggleVisualModifier: (
    profile: ContextProfile,
    key: VisualModifierKey,
    enabled: boolean,
  ) => Promise<void>;
  onUpdateRedirect: (
    profile: ContextProfile,
    platform: PlatformId,
    targetPath: string,
  ) => Promise<void>;
  onResetPlatform: (
    profile: ContextProfile,
    platform: PlatformId,
  ) => Promise<void>;
}

function matchesQuery(def: SwitchDefinition, query: string): boolean {
  if (!query) return true;
  const platformName =
    def.platform === 'global'
      ? 'global visual playback modifier'
      : `${def.platform} ${PLATFORM_DISPLAY_NAMES[def.platform]}`;
  const categoryName = CATEGORY_LABELS[def.category];
  const haystack =
    `${def.label} ${def.description} ${def.ruleKey} ${platformName} ${categoryName}`.toLowerCase();
  return haystack.includes(query);
}

function countEnabledForPlatform(
  profile: ContextProfile,
  platform: PlatformId,
): number {
  const rules = profile.rules[platform];
  return PLATFORM_SWITCHES[platform].reduce(
    (sum, def) => sum + (rules[def.ruleKey] === true ? 1 : 0),
    0,
  );
}

export function ControlsTab({
  profile,
  isProfileActive,
  activeProfileName,
  onEditActiveProfile,
  onActivateProfile,
  onToggleRule,
  onToggleVisualModifier,
  onUpdateRedirect,
  onResetPlatform,
}: ControlsTabProps) {
  const [search, setSearch] = useState('');
  const [scope, setScope] = useState<FilterScope>('all');
  const [openState, setOpenState] = useState<Record<string, boolean>>({
    visual: true,
    redirects: false,
    youtube: true,
  });
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const normalizedQuery = search.trim().toLowerCase();
  const isSearching = normalizedQuery.length > 0;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/') return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const filteredGlobal = useMemo(
    () =>
      scope === 'all' || scope === 'visual'
        ? GLOBAL_SWITCHES.filter((def) => matchesQuery(def, normalizedQuery))
        : [],
    [normalizedQuery, scope],
  );

  const filteredByPlatform = useMemo(() => {
    const result: Array<{ platform: PlatformId; items: SwitchDefinition[] }> =
      [];
    for (const pid of PLATFORM_IDS) {
      if (scope !== 'all' && scope !== pid) continue;
      const items = PLATFORM_SWITCHES[pid].filter((def) =>
        matchesQuery(def, normalizedQuery),
      );
      if (items.length > 0 || (scope === pid && !isSearching)) {
        result.push({ platform: pid, items });
      }
    }
    return result;
  }, [isSearching, normalizedQuery, scope]);

  const totalMatches =
    filteredGlobal.length +
    filteredByPlatform.reduce((sum, group) => sum + group.items.length, 0);

  const singlePlatform =
    scope !== 'all' && scope !== 'visual' ? scope : null;

  const sectionKeys = useMemo(() => {
    const keys: string[] = [];
    if (filteredGlobal.length > 0) keys.push('visual');
    if (scope === 'all' && !isSearching) keys.push('redirects');
    if (singlePlatform) {
      for (const cat of SWITCH_CATEGORIES) {
        const items =
          filteredByPlatform[0]?.items.filter((d) => d.category === cat) ?? [];
        if (items.length > 0) keys.push(`${singlePlatform}:${cat}`);
      }
    } else {
      for (const group of filteredByPlatform) {
        keys.push(group.platform);
      }
    }
    return keys;
  }, [filteredByPlatform, filteredGlobal.length, isSearching, scope, singlePlatform]);

  const allExpanded =
    sectionKeys.length > 0 &&
    sectionKeys.every((key) =>
      singlePlatform ? openState[key] !== false : openState[key] === true,
    );

  const handleToggleAll = () => {
    const nextOpen = !allExpanded;
    const next: Record<string, boolean> = { ...openState };
    for (const key of sectionKeys) {
      next[key] = nextOpen;
    }
    setOpenState(next);
  };

  const setSectionOpen = (key: string, open: boolean) => {
    setOpenState((prev) => (prev[key] === open ? prev : { ...prev, [key]: open }));
  };

  const activePlatformForReset: PlatformId | null = singlePlatform;

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">
            Granular Controls
          </h1>
          <p
            className="text-[13px]"
            style={{ color: 'var(--fl-text-muted)' }}
          >
            <span className="tabular-nums font-medium" style={{ color: 'var(--fl-text)' }}>
              {SWITCH_REGISTRY.length}
            </span>{' '}
            switches across{' '}
            <span className="tabular-nums font-medium" style={{ color: 'var(--fl-text)' }}>
              {PLATFORM_IDS.length}
            </span>{' '}
            platforms. All switches default to OFF on fresh install.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex h-8 items-center gap-2 rounded-md border px-2.5 text-xs"
            style={{
              backgroundColor: 'var(--fl-surface)',
              borderColor: isProfileActive
                ? 'var(--fl-accent-border)'
                : 'var(--fl-border)',
            }}
          >
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{
                backgroundColor: isProfileActive
                  ? 'var(--fl-accent)'
                  : 'var(--fl-text-muted)',
              }}
              aria-hidden="true"
            />
            <span style={{ color: 'var(--fl-text-muted)' }}>Editing:</span>
            <span className="font-medium">{profile.name}</span>
            {!isProfileActive ? (
              <button
                type="button"
                onClick={() => void onActivateProfile(profile.id)}
                className="ml-1 cursor-pointer font-medium underline underline-offset-2"
                style={{ color: 'var(--fl-accent)' }}
              >
                Activate
              </button>
            ) : null}
          </div>

          {activePlatformForReset ? (
            <button
              type="button"
              onClick={() => void onResetPlatform(profile, activePlatformForReset)}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-3 text-xs font-medium transition-colors"
              style={{
                backgroundColor: 'var(--fl-surface)',
                borderColor: 'var(--fl-border)',
                color: 'var(--fl-text)',
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reset platform to OFF
            </button>
          ) : null}
        </div>
      </header>

      {/* Inactive Profile Warning Banner */}
      {!isProfileActive ? (
        <div
          role="status"
          data-fl-inactive-profile-banner="true"
          className="flex flex-wrap items-center justify-between gap-3 rounded-md border px-3.5 py-2.5 text-xs"
          style={{
            backgroundColor: 'var(--fl-warning-subtle)',
            borderColor: 'var(--fl-warning-border)',
            color: 'var(--fl-warning)',
          }}
        >
          <div className="flex min-w-0 items-start gap-2">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              You are editing <strong>&ldquo;{profile.name}&rdquo;</strong>, which
              is not active. Active profile:{' '}
              <strong>&ldquo;{activeProfileName}&rdquo;</strong>. Changes won&apos;t
              affect open tabs or the popup until activated.
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onEditActiveProfile}
              className="h-7 cursor-pointer rounded border px-2.5 text-[11.5px] font-medium"
              style={{
                backgroundColor: 'var(--fl-surface)',
                borderColor: 'var(--fl-warning-border)',
                color: 'var(--fl-text)',
              }}
            >
              Edit Active ({activeProfileName})
            </button>
            <button
              type="button"
              onClick={() => void onActivateProfile(profile.id)}
              className="h-7 cursor-pointer rounded px-2.5 text-[11.5px] font-semibold"
              style={{
                backgroundColor: 'var(--fl-accent)',
                color: '#ffffff',
              }}
            >
              Activate {profile.name}
            </button>
          </div>
        </div>
      ) : null}

      {/* Sticky Search & Filter Bar */}
      <section
        aria-label="Search and filter controls"
        className="sticky top-0 z-10 flex flex-col gap-3 border-b pb-4 pt-1"
        style={{
          backgroundColor: 'var(--fl-bg)',
          borderColor: 'var(--fl-border)',
        }}
      >
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
              style={{ color: 'var(--fl-text-muted)' }}
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search switches"
              placeholder="Search 100+ switches by name, description, or platform…"
              className="h-9 w-full rounded-md border pl-9 pr-9 text-[13px]"
              style={{
                backgroundColor: 'var(--fl-surface)',
                borderColor: 'var(--fl-border)',
                color: 'var(--fl-text)',
              }}
            />
            <kbd
              aria-hidden="true"
              className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded border px-1.5 py-0.5 font-mono text-[10px]"
              style={{
                backgroundColor: 'var(--fl-surface-elevated)',
                borderColor: 'var(--fl-border)',
                color: 'var(--fl-text-muted)',
              }}
            >
              /
            </kbd>
          </div>

          <button
            type="button"
            aria-expanded={allExpanded}
            onClick={handleToggleAll}
            className="h-9 shrink-0 cursor-pointer rounded-md border px-3 text-xs font-medium transition-colors"
            style={{
              backgroundColor: 'var(--fl-surface)',
              borderColor: 'var(--fl-border)',
              color: 'var(--fl-text-secondary)',
            }}
          >
            {allExpanded ? 'Collapse all' : 'Expand all'}
          </button>
        </div>

        <div
          role="group"
          aria-label="Filter switches by platform"
          className="flex flex-wrap items-center gap-1.5"
        >
          <button
            type="button"
            aria-pressed={scope === 'all'}
            onClick={() => setScope('all')}
            className="tabular-nums cursor-pointer rounded-md border px-2.5 py-1 text-xs font-medium transition-colors"
            style={
              scope === 'all'
                ? {
                    backgroundColor: 'var(--fl-segment-active-bg)',
                    borderColor: 'var(--fl-segment-active-bg)',
                    color: 'var(--fl-segment-active-text)',
                  }
                : {
                    backgroundColor: 'var(--fl-surface)',
                    borderColor: 'var(--fl-border)',
                    color: 'var(--fl-text-muted)',
                  }
            }
          >
            All ({SWITCH_REGISTRY.length})
          </button>

          {PLATFORM_IDS.map((pid) => {
            const selected = scope === pid;
            const total = PLATFORM_SWITCHES[pid].length;
            return (
              <button
                key={pid}
                type="button"
                aria-pressed={selected}
                onClick={() => {
                  setScope(pid);
                  setSectionOpen(pid, true);
                }}
                className="tabular-nums cursor-pointer rounded-md border px-2.5 py-1 text-xs font-medium transition-colors"
                style={
                  selected
                    ? {
                        backgroundColor: 'var(--fl-segment-active-bg)',
                        borderColor: 'var(--fl-segment-active-bg)',
                        color: 'var(--fl-segment-active-text)',
                      }
                    : {
                        backgroundColor: 'var(--fl-surface)',
                        borderColor: 'var(--fl-border)',
                        color: 'var(--fl-text-muted)',
                      }
                }
              >
                {PLATFORM_DISPLAY_NAMES[pid]} ({total})
              </button>
            );
          })}

          <button
            type="button"
            aria-pressed={scope === 'visual'}
            onClick={() => {
              setScope('visual');
              setSectionOpen('visual', true);
            }}
            className="tabular-nums cursor-pointer rounded-md border px-2.5 py-1 text-xs font-medium transition-colors"
            style={
              scope === 'visual'
                ? {
                    backgroundColor: 'var(--fl-segment-active-bg)',
                    borderColor: 'var(--fl-segment-active-bg)',
                    color: 'var(--fl-segment-active-text)',
                  }
                : {
                    backgroundColor: 'var(--fl-surface)',
                    borderColor: 'var(--fl-border)',
                    color: 'var(--fl-text-muted)',
                  }
            }
          >
            Visual Modifiers ({GLOBAL_SWITCHES.length})
          </button>
        </div>
      </section>

      {totalMatches === 0 && isSearching ? (
        <div
          className="rounded-md border p-8 text-center text-sm"
          style={{
            backgroundColor: 'var(--fl-surface)',
            borderColor: 'var(--fl-border)',
            color: 'var(--fl-text-muted)',
          }}
        >
          No switches match &ldquo;{search.trim()}&rdquo;. Try searching for
          &ldquo;Shorts&rdquo;, &ldquo;Grok&rdquo;, &ldquo;autoplay&rdquo;, or
          &ldquo;like counts&rdquo;.
        </div>
      ) : null}

      {/* Accordions */}
      <div className="flex flex-col gap-4">
        {/* Global Visual & Playback Modifiers */}
        {filteredGlobal.length > 0 ? (
          <details
            className="fl-accordion overflow-hidden rounded-md border"
            style={{
              backgroundColor: 'var(--fl-surface)',
              borderColor: 'var(--fl-border)',
            }}
            open={isSearching || openState['visual'] === true}
            onToggle={(e) =>
              setSectionOpen('visual', (e.currentTarget as HTMLDetailsElement).open)
            }
          >
            <summary
              className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3"
              style={{ backgroundColor: 'var(--fl-surface-low)' }}
            >
              <div className="flex flex-wrap items-center gap-2.5">
                <ChevronDown
                  className="fl-chevron h-4 w-4 shrink-0"
                  style={{ color: 'var(--fl-text-muted)' }}
                  aria-hidden="true"
                />
                <span className="text-sm font-semibold">
                  Visual &amp; Playback Modifiers (Global)
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {GLOBAL_SWITCHES.map((def) => {
                    const modKey = def.visualModifierKey;
                    const enabled = modKey
                      ? profile.visualModifiers[modKey] === true
                      : false;
                    return (
                      <span
                        key={def.id}
                        className="rounded border px-1.5 py-0.5 font-mono text-[11px]"
                        style={{
                          backgroundColor: enabled
                            ? 'var(--fl-accent-subtle)'
                            : 'var(--fl-surface-elevated)',
                          borderColor: enabled
                            ? 'var(--fl-accent-border)'
                            : 'var(--fl-border)',
                          color: enabled
                            ? 'var(--fl-accent)'
                            : 'var(--fl-text-muted)',
                        }}
                      >
                        {def.label}: {enabled ? 'ON' : 'OFF'}
                      </span>
                    );
                  })}
                </div>
              </div>
            </summary>

            <div className="divide-y border-t" style={{ borderColor: 'var(--fl-border)' }}>
              {filteredGlobal.map((def) => {
                const modKey = def.visualModifierKey;
                const enabled = modKey
                  ? profile.visualModifiers[modKey] === true
                  : false;
                const labelId = `fl-opt-${def.id}`;
                return (
                  <div
                    key={def.id}
                    className="flex items-center justify-between gap-6 px-4 py-3.5"
                    style={{ borderColor: 'var(--fl-border)' }}
                  >
                    <div className="min-w-0">
                      <span id={labelId} className="block text-[13px] font-medium">
                        {def.label}
                      </span>
                      <span
                        className="block text-xs"
                        style={{ color: 'var(--fl-text-muted)' }}
                      >
                        {def.description}
                      </span>
                    </div>
                    <Switch
                      size="md"
                      checked={enabled}
                      aria-labelledby={labelId}
                      onChange={(next) => {
                        if (!modKey) return;
                        void onToggleVisualModifier(profile, modKey, next);
                      }}
                    />
                  </div>
                );
              })}
            </div>
          </details>
        ) : null}

        {/* Default Landing Feeds */}
        {scope === 'all' && !isSearching ? (
          <details
            className="fl-accordion overflow-hidden rounded-md border"
            style={{
              backgroundColor: 'var(--fl-surface)',
              borderColor: 'var(--fl-border)',
            }}
            open={openState['redirects'] === true}
            onToggle={(e) =>
              setSectionOpen(
                'redirects',
                (e.currentTarget as HTMLDetailsElement).open,
              )
            }
          >
            <summary
              className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3"
              style={{ backgroundColor: 'var(--fl-surface-low)' }}
            >
              <div className="flex items-center gap-2.5">
                <ChevronDown
                  className="fl-chevron h-4 w-4 shrink-0"
                  style={{ color: 'var(--fl-text-muted)' }}
                  aria-hidden="true"
                />
                <span className="text-sm font-semibold">
                  Default Landing Feeds
                </span>
                <span
                  className="tabular-nums rounded border px-1.5 py-0.5 font-mono text-[11px]"
                  style={{
                    backgroundColor: 'var(--fl-surface-elevated)',
                    borderColor: 'var(--fl-border)',
                    color: 'var(--fl-text-muted)',
                  }}
                >
                  {Object.keys(profile.defaultRedirects).length} configured
                </span>
              </div>
            </summary>

            <div className="divide-y border-t" style={{ borderColor: 'var(--fl-border)' }}>
              {PLATFORM_IDS.map((pid) => {
                const selectId = `fl-redirect-${pid}`;
                const options = DEFAULT_LANDING_OPTIONS[pid];
                const current = profile.defaultRedirects[pid] ?? '';
                return (
                  <div
                    key={pid}
                    className="flex flex-wrap items-center justify-between gap-4 px-4 py-3"
                    style={{ borderColor: 'var(--fl-border)' }}
                  >
                    <label htmlFor={selectId} className="text-[13px] font-medium">
                      {PLATFORM_DISPLAY_NAMES[pid]}
                    </label>
                    <select
                      id={selectId}
                      value={current}
                      onChange={(e) =>
                        void onUpdateRedirect(profile, pid, e.target.value)
                      }
                      className="h-8 cursor-pointer rounded-md border px-2.5 font-mono text-xs"
                      style={{
                        backgroundColor: 'var(--fl-surface-low)',
                        borderColor: 'var(--fl-border)',
                        color: 'var(--fl-text)',
                      }}
                    >
                      {options.map((opt) => (
                        <option key={opt.value || 'default'} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })}
            </div>
          </details>
        ) : null}

        {/* Single-Platform Category Accordions */}
        {singlePlatform ? (
          <>
            {/* Per-site Default Landing Feed row */}
            {!isSearching ? (
              <div
                className="flex flex-wrap items-center justify-between gap-4 rounded-md border px-4 py-3"
                style={{
                  backgroundColor: 'var(--fl-surface)',
                  borderColor: 'var(--fl-border)',
                }}
              >
                <div>
                  <label
                    htmlFor={`fl-single-redirect-${singlePlatform}`}
                    className="block text-[13px] font-medium"
                  >
                    Default Landing Feed ({PLATFORM_DISPLAY_NAMES[singlePlatform]})
                  </label>
                  <span
                    className="block text-xs"
                    style={{ color: 'var(--fl-text-muted)' }}
                  >
                    Destination used when blocked short-form or root feed routes redirect.
                  </span>
                </div>
                <select
                  id={`fl-single-redirect-${singlePlatform}`}
                  value={profile.defaultRedirects[singlePlatform] ?? ''}
                  onChange={(e) =>
                    void onUpdateRedirect(profile, singlePlatform, e.target.value)
                  }
                  className="h-8 cursor-pointer rounded-md border px-2.5 font-mono text-xs"
                  style={{
                    backgroundColor: 'var(--fl-surface-low)',
                    borderColor: 'var(--fl-border)',
                    color: 'var(--fl-text)',
                  }}
                >
                  {DEFAULT_LANDING_OPTIONS[singlePlatform].map((opt) => (
                    <option key={opt.value || 'default'} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            {SWITCH_CATEGORIES.map((category) => {
              const items =
                filteredByPlatform[0]?.items.filter(
                  (d) => d.category === category,
                ) ?? [];
              if (items.length === 0) return null;
              const secKey = `${singlePlatform}:${category}`;
              const activeInCat = items.reduce(
                (sum, def) =>
                  sum +
                  (profile.rules[singlePlatform][def.ruleKey] === true ? 1 : 0),
                0,
              );
              const isOpen =
                isSearching ||
                (openState[secKey] !== undefined ? openState[secKey] : true);

              return (
                <details
                  key={secKey}
                  className="fl-accordion overflow-hidden rounded-md border"
                  style={{
                    backgroundColor: 'var(--fl-surface)',
                    borderColor: 'var(--fl-border)',
                  }}
                  open={isOpen}
                  onToggle={(e) =>
                    setSectionOpen(
                      secKey,
                      (e.currentTarget as HTMLDetailsElement).open,
                    )
                  }
                >
                  <summary
                    className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3"
                    style={{ backgroundColor: 'var(--fl-surface-low)' }}
                  >
                    <div className="flex items-center gap-2.5">
                      <ChevronDown
                        className="fl-chevron h-4 w-4 shrink-0"
                        style={{ color: 'var(--fl-text-muted)' }}
                        aria-hidden="true"
                      />
                      <span className="text-sm font-semibold">
                        {CATEGORY_LABELS[category]}
                      </span>
                      <span
                        className="tabular-nums rounded border px-1.5 py-0.5 font-mono text-[11px]"
                        style={{
                          backgroundColor: 'var(--fl-surface-elevated)',
                          borderColor: 'var(--fl-border)',
                          color: 'var(--fl-text-muted)',
                        }}
                      >
                        {activeInCat}/{items.length} active
                      </span>
                    </div>
                  </summary>

                  <div
                    className="divide-y border-t"
                    style={{ borderColor: 'var(--fl-border)' }}
                  >
                    {items.map((def) => {
                      const enabled =
                        profile.rules[singlePlatform][def.ruleKey] === true;
                      const labelId = `fl-opt-${def.id}`;
                      return (
                        <div
                          key={def.id}
                          className="flex items-center justify-between gap-6 px-4 py-3.5"
                          style={{ borderColor: 'var(--fl-border)' }}
                        >
                          <div className="min-w-0">
                            <span
                              id={labelId}
                              className="block text-[13px] font-medium"
                            >
                              {def.label}
                            </span>
                            <span
                              className="block text-xs"
                              style={{ color: 'var(--fl-text-muted)' }}
                            >
                              {def.description}
                            </span>
                          </div>
                          <Switch
                            size="md"
                            checked={enabled}
                            aria-labelledby={labelId}
                            onChange={(next) =>
                              void onToggleRule(
                                profile.id,
                                singlePlatform,
                                def.ruleKey,
                                next,
                              )
                            }
                          />
                        </div>
                      );
                    })}
                  </div>
                </details>
              );
            })}
          </>
        ) : (
          /* All-Platforms View: Platform Accordions */
          filteredByPlatform.map(({ platform, items }) => {
            const activeCount = countEnabledForPlatform(profile, platform);
            const totalCount = PLATFORM_SWITCHES[platform].length;
            const isOpen = isSearching || openState[platform] === true;

            return (
              <details
                key={platform}
                className="fl-accordion overflow-hidden rounded-md border"
                style={{
                  backgroundColor: 'var(--fl-surface)',
                  borderColor: 'var(--fl-border)',
                }}
                open={isOpen}
                onToggle={(e) =>
                  setSectionOpen(
                    platform,
                    (e.currentTarget as HTMLDetailsElement).open,
                  )
                }
              >
                <summary
                  className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3"
                  style={{ backgroundColor: 'var(--fl-surface-low)' }}
                >
                  <div className="flex items-center gap-2.5">
                    <ChevronDown
                      className="fl-chevron h-4 w-4 shrink-0"
                      style={{ color: 'var(--fl-text-muted)' }}
                      aria-hidden="true"
                    />
                    <span className="text-sm font-semibold">
                      {PLATFORM_DISPLAY_NAMES[platform]}
                    </span>
                    <span
                      className="tabular-nums rounded border px-1.5 py-0.5 font-mono text-[11px]"
                      style={{
                        backgroundColor: 'var(--fl-surface-elevated)',
                        borderColor: 'var(--fl-border)',
                        color: 'var(--fl-text-muted)',
                      }}
                    >
                      {activeCount}/{totalCount} active
                    </span>
                  </div>

                  <button
                    type="button"
                    aria-label={`Reset ${PLATFORM_DISPLAY_NAMES[platform]} to OFF`}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      void onResetPlatform(profile, platform);
                    }}
                    className="inline-flex h-7 cursor-pointer items-center gap-1 rounded border px-2 text-[11px] font-medium transition-colors"
                    style={{
                      backgroundColor: 'var(--fl-surface-elevated)',
                      borderColor: 'var(--fl-border)',
                      color: 'var(--fl-text-muted)',
                    }}
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    Reset to OFF
                  </button>
                </summary>

                <div
                  className="divide-y border-t"
                  style={{ borderColor: 'var(--fl-border)' }}
                >
                  {items.map((def) => {
                    const enabled =
                      profile.rules[platform][def.ruleKey] === true;
                    const labelId = `fl-opt-${def.id}`;
                    return (
                      <div
                        key={def.id}
                        className="flex items-center justify-between gap-6 px-4 py-3"
                        style={{ borderColor: 'var(--fl-border)' }}
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              id={labelId}
                              className="text-[13px] font-medium"
                            >
                              {def.label}
                            </span>
                            <span
                              className="rounded px-1.5 py-0.5 text-[10px]"
                              style={{
                                backgroundColor: 'var(--fl-surface-elevated)',
                                color: 'var(--fl-text-muted)',
                              }}
                            >
                              {CATEGORY_LABELS[def.category]}
                            </span>
                          </div>
                          <span
                            className="block text-xs"
                            style={{ color: 'var(--fl-text-muted)' }}
                          >
                            {def.description}
                          </span>
                        </div>
                        <Switch
                          size="md"
                          checked={enabled}
                          aria-labelledby={labelId}
                          onChange={(next) =>
                            void onToggleRule(
                              profile.id,
                              platform,
                              def.ruleKey,
                              next,
                            )
                          }
                        />
                      </div>
                    );
                  })}
                </div>
              </details>
            );
          })
        )}
      </div>
    </div>
  );
}
