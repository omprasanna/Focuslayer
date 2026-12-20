import { useState, type FormEvent } from 'react';
import { Crosshair, Plus, Trash2 } from 'lucide-react';
import { Switch } from '../../../src/components/Switch.tsx';
import { sendRequest } from '../../../src/messaging/bus.ts';
import { whitelistIdentifiersMatch } from '../../../src/utils/whitelistKeys.ts';
import {
  PLATFORM_IDS,
  type KeywordFilter,
  type PlatformId,
  type WhitelistEntry,
  type ZappedElement,
} from '../../../src/types/index.ts';
import {
  PLATFORM_DISPLAY_NAMES,
  WHITELIST_EXEMPTION_OPTIONS,
  type RulesSubSection,
} from '../tabs.ts';

export interface RulesZapperTabProps {
  keywords: readonly KeywordFilter[];
  whitelist: readonly WhitelistEntry[];
  zapped: readonly ZappedElement[];
  initialSubSection?: RulesSubSection;
  onSaveKeywords: (next: KeywordFilter[]) => Promise<boolean>;
  onSaveWhitelist: (next: WhitelistEntry[]) => Promise<boolean>;
  onSaveZapped: (next: ZappedElement[]) => Promise<boolean>;
}

interface TestResultState {
  status: 'testing' | 'ok' | 'warn' | 'error';
  text: string;
}

function formatScope(platforms: KeywordFilter['platforms']): string {
  if (platforms[0] === 'ALL') return 'All Platforms';
  return platforms
    .map((pid) => PLATFORM_DISPLAY_NAMES[pid as PlatformId] ?? pid)
    .join(', ');
}

function toggleExemptionList(
  current: readonly string[],
  ruleKey: string,
): string[] {
  if (ruleKey === '*') {
    return current.includes('*') ? [] : ['*'];
  }
  const withoutWildcard = current.filter((k) => k !== '*');
  if (withoutWildcard.includes(ruleKey)) {
    return withoutWildcard.filter((k) => k !== ruleKey);
  }
  return [...withoutWildcard, ruleKey];
}

export function RulesZapperTab({
  keywords,
  whitelist,
  zapped,
  initialSubSection = 'all',
  onSaveKeywords,
  onSaveWhitelist,
  onSaveZapped,
}: RulesZapperTabProps) {
  const [subSection, setSubSection] =
    useState<RulesSubSection>(initialSubSection);

  // Keyword form state
  const [pattern, setPattern] = useState('');
  const [isRegex, setIsRegex] = useState(false);
  const [scopeAll, setScopeAll] = useState(true);
  const [selectedPlatforms, setSelectedPlatforms] = useState<PlatformId[]>([
    'youtube',
  ]);
  const [keywordError, setKeywordError] = useState<string | null>(null);

  // Whitelist form state
  const [wlPlatform, setWlPlatform] = useState<PlatformId>('youtube');
  const [wlIdentifier, setWlIdentifier] = useState('');
  const [wlLabel, setWlLabel] = useState('');
  const [wlExemptions, setWlExemptions] = useState<string[]>([
    'blur_thumbnails',
    'hide_comments',
  ]);
  const [wlError, setWlError] = useState<string | null>(null);

  // Zapper test highlight feedback keyed by entry ID
  const [testResults, setTestResults] = useState<Record<string, TestResultState>>(
    {},
  );

  const handleToggleScopePlatform = (pid: PlatformId) => {
    setSelectedPlatforms((prev) =>
      prev.includes(pid) ? prev.filter((id) => id !== pid) : [...prev, pid],
    );
  };

  const handleAddKeyword = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = pattern.trim();
    if (!trimmed) {
      setKeywordError('Enter a keyword or regex pattern.');
      return;
    }
    if (isRegex) {
      try {
        new RegExp(trimmed, 'i');
      } catch (err) {
        setKeywordError(
          `Invalid regex: ${err instanceof Error ? err.message : String(err)}`,
        );
        return;
      }
    }
    if (!scopeAll && selectedPlatforms.length === 0) {
      setKeywordError('Select at least one platform or choose All Platforms.');
      return;
    }

    setKeywordError(null);
    const entry: KeywordFilter = {
      id: crypto.randomUUID(),
      pattern: trimmed,
      isRegex,
      platforms: scopeAll ? ['ALL'] : [...selectedPlatforms],
      enabled: true,
      createdAt: new Date().toISOString(),
    };
    const ok = await onSaveKeywords([...keywords, entry]);
    if (ok) {
      setPattern('');
    }
  };

  const handleToggleKeyword = async (id: string, enabled: boolean) => {
    await onSaveKeywords(
      keywords.map((k) => (k.id === id ? { ...k, enabled } : k)),
    );
  };

  const handleDeleteKeyword = async (id: string) => {
    await onSaveKeywords(keywords.filter((k) => k.id !== id));
  };

  const handleAddWhitelist = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedId = wlIdentifier.trim();
    if (!trimmedId) {
      setWlError('Enter a channel handle, profile slug, or subreddit.');
      return;
    }
    if (wlExemptions.length === 0) {
      setWlError('Choose at least one exemption.');
      return;
    }
    const duplicate = whitelist.some(
      (item) =>
        item.platform === wlPlatform &&
        whitelistIdentifiersMatch(item.identifier, trimmedId),
    );
    if (duplicate) {
      setWlError(
        'This channel or account is already whitelisted on this platform.',
      );
      return;
    }

    setWlError(null);
    const entry: WhitelistEntry = {
      id: crypto.randomUUID(),
      platform: wlPlatform,
      identifier: trimmedId,
      label: wlLabel.trim() || trimmedId,
      exemptRules: [...wlExemptions],
      createdAt: new Date().toISOString(),
    };
    const ok = await onSaveWhitelist([...whitelist, entry]);
    if (ok) {
      setWlIdentifier('');
      setWlLabel('');
    }
  };

  const handleToggleWhitelistExemption = async (
    entry: WhitelistEntry,
    ruleKey: string,
  ) => {
    const nextExempt = toggleExemptionList(entry.exemptRules, ruleKey);
    await onSaveWhitelist(
      whitelist.map((item) =>
        item.id === entry.id ? { ...item, exemptRules: nextExempt } : item,
      ),
    );
  };

  const handleDeleteWhitelist = async (id: string) => {
    await onSaveWhitelist(whitelist.filter((item) => item.id !== id));
  };

  const handleToggleZapped = async (id: string, enabled: boolean) => {
    await onSaveZapped(
      zapped.map((item) => (item.id === id ? { ...item, enabled } : item)),
    );
  };

  const handleDeleteZapped = async (id: string) => {
    await onSaveZapped(zapped.filter((item) => item.id !== id));
  };

  const handleTestSelector = async (entry: ZappedElement) => {
    setTestResults((prev) => ({
      ...prev,
      [entry.id]: { status: 'testing', text: 'Testing…' },
    }));

    const res = await sendRequest('TEST_ZAPPED_SELECTOR', {
      platform: entry.platform,
      hostname: entry.hostname,
      cssSelector: entry.cssSelector,
    });

    if (!res.ok) {
      setTestResults((prev) => ({
        ...prev,
        [entry.id]: { status: 'error', text: res.message },
      }));
      return;
    }

    if (!res.data.valid) {
      setTestResults((prev) => ({
        ...prev,
        [entry.id]: {
          status: 'error',
          text: res.data.error ?? 'Invalid selector',
        },
      }));
      return;
    }

    if (res.data.openTabsCount === 0) {
      // Validate selector syntax locally when no matching tab is open
      try {
        document.createDocumentFragment().querySelectorAll(entry.cssSelector);
        setTestResults((prev) => ({
          ...prev,
          [entry.id]: {
            status: 'warn',
            text: `Valid syntax · No open ${entry.hostname} tab`,
          },
        }));
      } catch (err) {
        setTestResults((prev) => ({
          ...prev,
          [entry.id]: {
            status: 'error',
            text:
              err instanceof Error ? err.message : 'Invalid CSS selector syntax',
          },
        }));
      }
      return;
    }

    setTestResults((prev) => ({
      ...prev,
      [entry.id]:
        res.data.matchedCount > 0
          ? {
              status: 'ok',
              text: `Highlighted ${res.data.matchedCount} match${
                res.data.matchedCount === 1 ? '' : 'es'
              }`,
            }
          : {
              status: 'warn',
              text: '0 matches on open tab',
            },
    }));
  };

  // Group zapped selectors by hostname
  const zappedByHost = new Map<string, ZappedElement[]>();
  for (const entry of zapped) {
    const group = zappedByHost.get(entry.hostname) ?? [];
    group.push(entry);
    zappedByHost.set(entry.hostname, group);
  }
  const hostGroups = [...zappedByHost.entries()].sort(([a], [b]) =>
    a.localeCompare(b),
  );

  const showKeywords = subSection === 'all' || subSection === 'keywords';
  const showWhitelist = subSection === 'all' || subSection === 'whitelist';
  const showZapper = subSection === 'all' || subSection === 'zapper';

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">
          Keywords, Whitelist &amp; Zapper
        </h1>
        <p className="text-[13px]" style={{ color: 'var(--fl-text-muted)' }}>
          Mute spoilers across feeds, exempt trusted channels, and inspect or
          test manually zapped CSS selectors.
        </p>
      </header>

      {/* Sub-section Filter */}
      <div
        role="group"
        aria-label="Filter content rule sections"
        className="inline-flex flex-wrap self-start gap-1 rounded-md border p-1"
        style={{
          backgroundColor: 'var(--fl-surface-low)',
          borderColor: 'var(--fl-border)',
        }}
      >
        {(
          [
            { id: 'all', label: 'All Sections' },
            { id: 'keywords', label: `Keyword Muter (${keywords.length})` },
            {
              id: 'whitelist',
              label: `Channel Whitelist (${whitelist.length})`,
            },
            { id: 'zapper', label: `Zapped Elements (${zapped.length})` },
          ] as const
        ).map((opt) => {
          const active = subSection === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              aria-pressed={active}
              onClick={() => setSubSection(opt.id)}
              className="tabular-nums cursor-pointer rounded px-2.5 py-1 text-xs font-medium transition-colors"
              style={{
                backgroundColor: active
                  ? 'var(--fl-surface-elevated)'
                  : 'transparent',
                color: active ? 'var(--fl-text)' : 'var(--fl-text-muted)',
              }}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      {/* Card 1: Keyword & Spoiler Muter */}
      {showKeywords ? (
        <section
          aria-labelledby="fl-keywords-heading"
          className="overflow-hidden rounded-md border"
          style={{
            backgroundColor: 'var(--fl-surface)',
            borderColor: 'var(--fl-border)',
          }}
        >
          <div
            className="flex items-center justify-between gap-4 border-b px-4 py-3"
            style={{
              backgroundColor: 'var(--fl-surface-low)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <h2 id="fl-keywords-heading" className="text-sm font-semibold">
              Cross-Platform Keyword &amp; Spoiler Muter
            </h2>
            <span
              className="tabular-nums rounded border px-2 py-0.5 font-mono text-[11px]"
              style={{
                backgroundColor: 'var(--fl-surface-elevated)',
                borderColor: 'var(--fl-border)',
                color: 'var(--fl-text-muted)',
              }}
            >
              {keywords.filter((k) => k.enabled).length} active
            </span>
          </div>

          <form
            onSubmit={(e) => void handleAddKeyword(e)}
            className="flex flex-col gap-3 border-b px-4 py-3"
            style={{ borderColor: 'var(--fl-border)' }}
          >
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={pattern}
                onChange={(e) => setPattern(e.target.value)}
                aria-label="Keyword or regex pattern"
                placeholder={
                  isRegex
                    ? 'Regex pattern, e.g. episode\\s*\\d+'
                    : 'Add keyword or phrase to mute…'
                }
                className="h-8 min-w-52 flex-1 rounded-md border px-2.5 text-[13px]"
                style={{
                  backgroundColor: 'var(--fl-surface-low)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text)',
                }}
              />

              <button
                type="button"
                aria-pressed={isRegex}
                onClick={() => setIsRegex((prev) => !prev)}
                className="h-8 cursor-pointer rounded-md border px-2.5 font-mono text-xs font-medium"
                style={{
                  backgroundColor: isRegex
                    ? 'var(--fl-accent-subtle)'
                    : 'var(--fl-surface-low)',
                  borderColor: isRegex
                    ? 'var(--fl-accent-border)'
                    : 'var(--fl-border)',
                  color: isRegex ? 'var(--fl-accent)' : 'var(--fl-text-muted)',
                }}
              >
                Regex
              </button>

              <button
                type="submit"
                className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-md px-3 text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--fl-segment-active-bg)',
                  color: 'var(--fl-segment-active-text)',
                }}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add Rule
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className="mr-1 text-xs"
                style={{ color: 'var(--fl-text-muted)' }}
              >
                Scope:
              </span>
              <button
                type="button"
                aria-pressed={scopeAll}
                onClick={() => setScopeAll(true)}
                className="cursor-pointer rounded border px-2 py-0.5 text-[11px] font-medium"
                style={{
                  backgroundColor: scopeAll
                    ? 'var(--fl-accent-subtle)'
                    : 'var(--fl-surface-low)',
                  borderColor: scopeAll
                    ? 'var(--fl-accent-border)'
                    : 'var(--fl-border)',
                  color: scopeAll ? 'var(--fl-accent)' : 'var(--fl-text-muted)',
                }}
              >
                All Platforms
              </button>
              {PLATFORM_IDS.map((pid) => {
                const selected = !scopeAll && selectedPlatforms.includes(pid);
                return (
                  <button
                    key={pid}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      if (scopeAll) {
                        setScopeAll(false);
                        setSelectedPlatforms([pid]);
                      } else {
                        handleToggleScopePlatform(pid);
                      }
                    }}
                    className="cursor-pointer rounded border px-2 py-0.5 text-[11px] font-medium"
                    style={{
                      backgroundColor: selected
                        ? 'var(--fl-accent-subtle)'
                        : 'var(--fl-surface-low)',
                      borderColor: selected
                        ? 'var(--fl-accent-border)'
                        : 'var(--fl-border)',
                      color: selected
                        ? 'var(--fl-accent)'
                        : 'var(--fl-text-muted)',
                    }}
                  >
                    {PLATFORM_DISPLAY_NAMES[pid]}
                  </button>
                );
              })}
            </div>

            {keywordError ? (
              <p
                role="alert"
                className="text-xs"
                style={{ color: 'var(--fl-error)' }}
              >
                {keywordError}
              </p>
            ) : null}
          </form>

          {keywords.length === 0 ? (
            <div
              className="px-4 py-6 text-center text-xs"
              style={{ color: 'var(--fl-text-muted)' }}
            >
              No muted keywords yet. Add a word, phrase, or regex pattern above.
            </div>
          ) : (
            <div className="divide-y" style={{ borderColor: 'var(--fl-border)' }}>
              {keywords.map((rule) => (
                <div
                  key={rule.id}
                  className="flex flex-wrap items-center justify-between gap-4 px-4 py-3"
                  style={{ borderColor: 'var(--fl-border)' }}
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                    <code className="font-mono text-xs font-medium">
                      {rule.pattern}
                    </code>
                    <span
                      className="rounded border px-1.5 py-0.5 font-mono text-[10px]"
                      style={{
                        backgroundColor: rule.isRegex
                          ? 'var(--fl-accent-subtle)'
                          : 'var(--fl-surface-low)',
                        borderColor: rule.isRegex
                          ? 'var(--fl-accent-border)'
                          : 'var(--fl-border)',
                        color: rule.isRegex
                          ? 'var(--fl-accent)'
                          : 'var(--fl-text-muted)',
                      }}
                    >
                      {rule.isRegex ? 'Regex' : 'Keyword'}
                    </span>
                    <span
                      className="text-xs"
                      style={{ color: 'var(--fl-text-muted)' }}
                    >
                      {formatScope(rule.platforms)}
                    </span>
                  </div>

                  <div className="flex items-center gap-3">
                    <Switch
                      checked={rule.enabled}
                      aria-label={`Toggle keyword rule ${rule.pattern}`}
                      onChange={(next) =>
                        void handleToggleKeyword(rule.id, next)
                      }
                    />
                    <button
                      type="button"
                      aria-label={`Delete keyword rule ${rule.pattern}`}
                      onClick={() => void handleDeleteKeyword(rule.id)}
                      className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded border"
                      style={{
                        backgroundColor: 'var(--fl-surface-low)',
                        borderColor: 'var(--fl-border)',
                        color: 'var(--fl-text-muted)',
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {/* Card 2: Channel & Account Whitelist */}
      {showWhitelist ? (
        <section
          aria-labelledby="fl-whitelist-heading"
          className="overflow-hidden rounded-md border"
          style={{
            backgroundColor: 'var(--fl-surface)',
            borderColor: 'var(--fl-border)',
          }}
        >
          <div
            className="flex items-center justify-between gap-4 border-b px-4 py-3"
            style={{
              backgroundColor: 'var(--fl-surface-low)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <h2 id="fl-whitelist-heading" className="text-sm font-semibold">
              Channel &amp; Account Whitelist
            </h2>
            <span
              className="tabular-nums rounded border px-2 py-0.5 font-mono text-[11px]"
              style={{
                backgroundColor: 'var(--fl-surface-elevated)',
                borderColor: 'var(--fl-border)',
                color: 'var(--fl-text-muted)',
              }}
            >
              {whitelist.length} whitelisted
            </span>
          </div>

          <form
            onSubmit={(e) => void handleAddWhitelist(e)}
            className="flex flex-col gap-3 border-b px-4 py-3"
            style={{ borderColor: 'var(--fl-border)' }}
          >
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={wlPlatform}
                onChange={(e) => setWlPlatform(e.target.value as PlatformId)}
                aria-label="Whitelist platform"
                className="h-8 cursor-pointer rounded-md border px-2 text-xs"
                style={{
                  backgroundColor: 'var(--fl-surface-low)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text)',
                }}
              >
                {PLATFORM_IDS.map((pid) => (
                  <option key={pid} value={pid}>
                    {PLATFORM_DISPLAY_NAMES[pid]}
                  </option>
                ))}
              </select>

              <input
                type="text"
                value={wlIdentifier}
                onChange={(e) => setWlIdentifier(e.target.value)}
                aria-label="Whitelist identifier"
                placeholder="@3blue1brown, r/typescript, or in/username"
                className="h-8 min-w-52 flex-1 rounded-md border px-2.5 text-[13px]"
                style={{
                  backgroundColor: 'var(--fl-surface-low)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text)',
                }}
              />

              <input
                type="text"
                value={wlLabel}
                onChange={(e) => setWlLabel(e.target.value)}
                aria-label="Whitelist display label"
                placeholder="Optional label"
                className="h-8 w-40 rounded-md border px-2.5 text-[13px]"
                style={{
                  backgroundColor: 'var(--fl-surface-low)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text)',
                }}
              />

              <button
                type="submit"
                className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-md border px-3 text-xs font-medium"
                style={{
                  backgroundColor: 'var(--fl-surface-elevated)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text)',
                }}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add to Whitelist
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <span
                className="text-xs"
                style={{ color: 'var(--fl-text-muted)' }}
              >
                Exemptions:
              </span>
              {WHITELIST_EXEMPTION_OPTIONS.map((opt) => (
                <label
                  key={opt.ruleKey}
                  className="inline-flex cursor-pointer items-center gap-1.5 text-xs"
                  style={{ color: 'var(--fl-text-secondary)' }}
                >
                  <input
                    type="checkbox"
                    checked={wlExemptions.includes(opt.ruleKey)}
                    onChange={() =>
                      setWlExemptions((prev) =>
                        toggleExemptionList(prev, opt.ruleKey),
                      )
                    }
                    className="h-3.5 w-3.5 cursor-pointer rounded"
                  />
                  <span>{opt.label}</span>
                </label>
              ))}
            </div>

            {wlError ? (
              <p
                role="alert"
                className="text-xs"
                style={{ color: 'var(--fl-error)' }}
              >
                {wlError}
              </p>
            ) : null}
          </form>

          {whitelist.length === 0 ? (
            <div
              className="px-4 py-6 text-center text-xs"
              style={{ color: 'var(--fl-text-muted)' }}
            >
              No whitelisted channels or accounts yet.
            </div>
          ) : (
            <div className="divide-y" style={{ borderColor: 'var(--fl-border)' }}>
              {whitelist.map((entry) => (
                <div
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-4 px-4 py-3"
                  style={{ borderColor: 'var(--fl-border)' }}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className="rounded border px-1.5 py-0.5 font-mono text-[10px]"
                      style={{
                        backgroundColor: 'var(--fl-surface-low)',
                        borderColor: 'var(--fl-border)',
                        color: 'var(--fl-text-muted)',
                      }}
                    >
                      {PLATFORM_DISPLAY_NAMES[entry.platform]}
                    </span>
                    <span className="font-mono text-xs font-medium">
                      {entry.identifier}
                    </span>
                    {entry.label !== entry.identifier ? (
                      <span
                        className="text-xs"
                        style={{ color: 'var(--fl-text-muted)' }}
                      >
                        ({entry.label})
                      </span>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    {WHITELIST_EXEMPTION_OPTIONS.map((opt) => (
                      <label
                        key={opt.ruleKey}
                        className="inline-flex cursor-pointer items-center gap-1.5 text-[11.5px]"
                        style={{ color: 'var(--fl-text-muted)' }}
                      >
                        <input
                          type="checkbox"
                          checked={entry.exemptRules.includes(opt.ruleKey)}
                          aria-label={`${entry.identifier} ${opt.label}`}
                          onChange={() =>
                            void handleToggleWhitelistExemption(
                              entry,
                              opt.ruleKey,
                            )
                          }
                          className="h-3.5 w-3.5 cursor-pointer rounded"
                        />
                        <span>{opt.label}</span>
                      </label>
                    ))}
                    <button
                      type="button"
                      aria-label={`Remove ${entry.identifier} from whitelist`}
                      onClick={() => void handleDeleteWhitelist(entry.id)}
                      className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded border"
                      style={{
                        backgroundColor: 'var(--fl-surface-low)',
                        borderColor: 'var(--fl-border)',
                        color: 'var(--fl-text-muted)',
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {/* Card 3: Zapped Elements Inspector */}
      {showZapper ? (
        <section
          aria-labelledby="fl-zapper-heading"
          className="overflow-hidden rounded-md border"
          style={{
            backgroundColor: 'var(--fl-surface)',
            borderColor: 'var(--fl-border)',
          }}
        >
          <div
            className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3"
            style={{
              backgroundColor: 'var(--fl-surface-low)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <div>
              <h2 id="fl-zapper-heading" className="text-sm font-semibold">
                Zapped Elements Inspector
              </h2>
              <p className="text-xs" style={{ color: 'var(--fl-text-muted)' }}>
                Custom CSS selectors created with the Click-to-Hide Element
                Zapper, grouped by domain.
              </p>
            </div>
            <span
              className="tabular-nums rounded border px-2 py-0.5 font-mono text-[11px]"
              style={{
                backgroundColor: 'var(--fl-surface-elevated)',
                borderColor: 'var(--fl-border)',
                color: 'var(--fl-text-muted)',
              }}
            >
              {zapped.length} selector{zapped.length === 1 ? '' : 's'}
            </span>
          </div>

          {hostGroups.length === 0 ? (
            <div
              className="px-4 py-6 text-center text-xs"
              style={{ color: 'var(--fl-text-muted)' }}
            >
              No zapped elements yet. Use &ldquo;Zap Element&rdquo; in the Popup
              or press <kbd className="rounded border px-1 font-mono">Alt+Shift+Z</kbd>{' '}
              on any supported site.
            </div>
          ) : (
            <div className="divide-y" style={{ borderColor: 'var(--fl-border)' }}>
              {hostGroups.map(([hostname, entries]) => (
                <div key={hostname} style={{ borderColor: 'var(--fl-border)' }}>
                  <div
                    className="flex items-center justify-between border-b px-4 py-2 font-mono text-xs font-medium"
                    style={{
                      backgroundColor: 'var(--fl-surface-elevated)',
                      borderColor: 'var(--fl-border)',
                      color: 'var(--fl-text-secondary)',
                    }}
                  >
                    <span>{hostname}</span>
                    <span
                      className="tabular-nums text-[11px]"
                      style={{ color: 'var(--fl-text-muted)' }}
                    >
                      {entries.length}
                    </span>
                  </div>

                  <div className="divide-y" style={{ borderColor: 'var(--fl-border)' }}>
                    {entries.map((entry) => {
                      const testState = testResults[entry.id];
                      return (
                        <div
                          key={entry.id}
                          className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                          style={{ borderColor: 'var(--fl-border)' }}
                        >
                          <div className="flex min-w-0 flex-col gap-1">
                            <span className="text-xs font-medium">
                              {entry.label}
                            </span>
                            <code
                              className="inline-block max-w-full truncate rounded border px-2 py-0.5 font-mono text-[11px]"
                              style={{
                                backgroundColor: 'var(--fl-surface-low)',
                                borderColor: 'var(--fl-border)',
                                color: 'var(--fl-text-muted)',
                              }}
                            >
                              {entry.cssSelector}
                            </code>
                            {testState ? (
                              <span
                                role="status"
                                className="text-[11px]"
                                style={{
                                  color:
                                    testState.status === 'ok'
                                      ? 'var(--fl-accent)'
                                      : testState.status === 'error'
                                        ? 'var(--fl-error)'
                                        : 'var(--fl-warning)',
                                }}
                              >
                                {testState.text}
                              </span>
                            ) : null}
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              aria-label={`Test selector ${entry.cssSelector}`}
                              onClick={() => void handleTestSelector(entry)}
                              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded border px-2 text-xs font-medium"
                              style={{
                                backgroundColor: 'var(--fl-surface-low)',
                                borderColor: 'var(--fl-border)',
                                color: 'var(--fl-text-secondary)',
                              }}
                            >
                              <Crosshair
                                className="h-3 w-3"
                                aria-hidden="true"
                              />
                              Test / Highlight
                            </button>

                            <Switch
                              checked={entry.enabled}
                              aria-label={`Toggle zapped selector ${entry.label}`}
                              onChange={(next) =>
                                void handleToggleZapped(entry.id, next)
                              }
                            />

                            <button
                              type="button"
                              aria-label={`Delete zapped selector ${entry.label}`}
                              onClick={() => void handleDeleteZapped(entry.id)}
                              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded border"
                              style={{
                                backgroundColor: 'var(--fl-surface-low)',
                                borderColor: 'var(--fl-border)',
                                color: 'var(--fl-text-muted)',
                              }}
                            >
                              <Trash2
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
