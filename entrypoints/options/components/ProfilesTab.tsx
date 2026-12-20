import { useState, type FormEvent } from 'react';
import { Check, Copy, Pencil, Plus, Trash2, X } from 'lucide-react';
import { Switch } from '../../../src/components/Switch.tsx';
import { BUILT_IN_PROFILE_IDS } from '../../../src/storage/defaults.ts';
import {
  PLATFORM_IDS,
  type AppMode,
  type ContextProfile,
  type FocusSchedule,
} from '../../../src/types/index.ts';

export interface ProfilesTabProps {
  profiles: Record<string, ContextProfile>;
  schedules: readonly FocusSchedule[];
  activeProfileId: string | null;
  effectiveProfileId: string;
  onActivateProfile: (profileId: string) => Promise<void>;
  onCustomizeProfile: (profileId: string) => void;
  onCreateProfile: (input: {
    name: string;
    baseMode: AppMode;
    cloneFromId: string;
  }) => Promise<boolean>;
  onCloneProfile: (profile: ContextProfile) => Promise<void>;
  onRenameProfile: (profile: ContextProfile, nextName: string) => Promise<boolean>;
  onDeleteProfile: (profileId: string) => Promise<void>;
}

function countEnabledSwitches(profile: ContextProfile): number {
  let count = 0;
  for (const platform of PLATFORM_IDS) {
    for (const enabled of Object.values(profile.rules[platform])) {
      if (enabled) count += 1;
    }
  }
  return count;
}

function summarizeModifiers(profile: ContextProfile): string | null {
  const mods: string[] = [];
  if (profile.visualModifiers.stopAutoplay) mods.push('Stop Autoplay');
  if (profile.visualModifiers.blurThumbnails) mods.push('Blur Thumbnails');
  if (profile.visualModifiers.grayscaleMode) mods.push('Grayscale');
  return mods.length > 0 ? mods.join(', ') : null;
}

export function ProfilesTab({
  profiles,
  schedules,
  effectiveProfileId,
  onActivateProfile,
  onCustomizeProfile,
  onCreateProfile,
  onCloneProfile,
  onRenameProfile,
  onDeleteProfile,
}: ProfilesTabProps) {
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newBaseMode, setNewBaseMode] = useState<AppMode>('USER');
  const [cloneFromId, setCloneFromId] = useState<string>(
    BUILT_IN_PROFILE_IDS.DEFAULT,
  );
  const [createError, setCreateError] = useState<string | null>(null);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const userModeProfile = profiles[BUILT_IN_PROFILE_IDS.USER_MODE];
  const creatorModeProfile = profiles[BUILT_IN_PROFILE_IDS.CREATOR_MODE];
  const justVideoProfile = profiles[BUILT_IN_PROFILE_IDS.JUST_THE_VIDEO];
  const noNumbersProfile = profiles[BUILT_IN_PROFILE_IDS.NO_NUMBERS];

  const customProfiles = Object.values(profiles)
    .filter((p) => !p.isBuiltIn)
    .sort((a, b) => a.name.localeCompare(b.name));

  const allProfilesList = Object.values(profiles);

  const handleCreateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) {
      setCreateError('Enter a profile name.');
      return;
    }
    setCreateError(null);
    const ok = await onCreateProfile({
      name: trimmed,
      baseMode: newBaseMode,
      cloneFromId,
    });
    if (ok) {
      setNewName('');
      setNewBaseMode('USER');
      setCloneFromId(BUILT_IN_PROFILE_IDS.DEFAULT);
      setShowCreate(false);
    }
  };

  const handleRenameSubmit = async (profile: ContextProfile) => {
    const trimmed = renameValue.trim();
    if (!trimmed) return;
    const ok = await onRenameProfile(profile, trimmed);
    if (ok) {
      setRenamingId(null);
      setRenameValue('');
    }
  };

  const scheduleCountFor = (profileId: string): number =>
    schedules.filter((s) => s.enabled && s.profileId === profileId).length;

  return (
    <div className="flex flex-col gap-8">
      {/* Header */}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">
            Profiles &amp; Presets
          </h1>
          <p
            className="text-[13px]"
            style={{ color: 'var(--fl-text-muted)' }}
          >
            Switch between strict consumption blocking and creator workflows, or
            manage unlimited custom Context Profiles.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setShowCreate((prev) => !prev);
            setCreateError(null);
          }}
          className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-3 text-xs font-semibold transition-opacity hover:opacity-90"
          style={{
            backgroundColor: 'var(--fl-segment-active-bg)',
            color: 'var(--fl-segment-active-text)',
          }}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          New Profile
        </button>
      </header>

      {/* Inline Create Panel */}
      {showCreate ? (
        <form
          onSubmit={(e) => void handleCreateSubmit(e)}
          className="flex flex-col gap-4 rounded-md border p-5"
          style={{
            backgroundColor: 'var(--fl-surface)',
            borderColor: 'var(--fl-accent-border)',
          }}
        >
          <h2 className="text-sm font-semibold">Create Custom Context Profile</h2>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div className="flex flex-col gap-1">
              <label
                htmlFor="fl-new-profile-name"
                className="text-xs font-medium"
                style={{ color: 'var(--fl-text-muted)' }}
              >
                Profile name
              </label>
              <input
                id="fl-new-profile-name"
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g., Deep Study"
                maxLength={100}
                className="h-8 rounded-md border px-2.5 text-[13px]"
                style={{
                  backgroundColor: 'var(--fl-surface-low)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text)',
                }}
              />
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor="fl-new-profile-mode"
                className="text-xs font-medium"
                style={{ color: 'var(--fl-text-muted)' }}
              >
                Base mode
              </label>
              <select
                id="fl-new-profile-mode"
                value={newBaseMode}
                onChange={(e) => setNewBaseMode(e.target.value as AppMode)}
                className="h-8 cursor-pointer rounded-md border px-2.5 text-[13px]"
                style={{
                  backgroundColor: 'var(--fl-surface-low)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text)',
                }}
              >
                <option value="USER">User Mode</option>
                <option value="CREATOR">Creator Mode</option>
              </select>
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor="fl-new-profile-clone"
                className="text-xs font-medium"
                style={{ color: 'var(--fl-text-muted)' }}
              >
                Clone rules from
              </label>
              <select
                id="fl-new-profile-clone"
                value={cloneFromId}
                onChange={(e) => setCloneFromId(e.target.value)}
                className="h-8 cursor-pointer rounded-md border px-2.5 text-[13px]"
                style={{
                  backgroundColor: 'var(--fl-surface-low)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text)',
                }}
              >
                {allProfilesList.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {createError ? (
            <p className="text-xs" style={{ color: 'var(--fl-error)' }} role="alert">
              {createError}
            </p>
          ) : null}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setShowCreate(false);
                setCreateError(null);
              }}
              className="h-8 cursor-pointer rounded-md border px-3 text-xs font-medium"
              style={{
                backgroundColor: 'var(--fl-surface-low)',
                borderColor: 'var(--fl-border)',
                color: 'var(--fl-text-secondary)',
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="h-8 cursor-pointer rounded-md px-3 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--fl-segment-active-bg)',
                color: 'var(--fl-segment-active-text)',
              }}
            >
              Create Profile
            </button>
          </div>
        </form>
      ) : null}

      {/* Built-In Operating Modes */}
      <section aria-labelledby="fl-modes-heading" className="flex flex-col gap-3">
        <h2 id="fl-modes-heading" className="text-base font-semibold">
          Built-In Operating Modes
        </h2>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {[
            {
              profile: userModeProfile,
              title: 'User Mode (Focus)',
              description:
                'Strips algorithmic feeds, short-form video, comments, and vanity metrics across all 7 sites.',
            },
            {
              profile: creatorModeProfile,
              title: 'Creator Mode (Post-Only)',
              description:
                'Hides algorithmic feeds, Explore, and trending rails while preserving Upload/Compose, Studio analytics, DMs, and Search.',
            },
          ].map(({ profile, title, description }) => {
            if (!profile) return null;
            const isActive = effectiveProfileId === profile.id;
            const count = countEnabledSwitches(profile);
            return (
              <article
                key={profile.id}
                className="flex flex-col justify-between gap-4 rounded-md border p-5"
                style={{
                  backgroundColor: 'var(--fl-surface)',
                  borderColor: isActive
                    ? 'var(--fl-accent)'
                    : 'var(--fl-border)',
                }}
              >
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold">{title}</h3>
                    {isActive ? (
                      <span
                        className="rounded border px-2 py-0.5 font-mono text-[10px] font-semibold"
                        style={{
                          backgroundColor: 'var(--fl-accent-subtle)',
                          borderColor: 'var(--fl-accent-border)',
                          color: 'var(--fl-accent)',
                        }}
                      >
                        ACTIVE
                      </span>
                    ) : null}
                  </div>
                  <p
                    className="text-[13px] leading-relaxed"
                    style={{ color: 'var(--fl-text-muted)' }}
                  >
                    {description}
                  </p>
                </div>

                <div
                  className="flex items-center justify-between gap-3 border-t pt-3"
                  style={{ borderColor: 'var(--fl-border)' }}
                >
                  <span
                    className="tabular-nums font-mono text-xs"
                    style={{ color: 'var(--fl-text-muted)' }}
                  >
                    {count} switches enabled
                  </span>
                  <div className="flex items-center gap-2">
                    {!isActive ? (
                      <button
                        type="button"
                        onClick={() => void onActivateProfile(profile.id)}
                        className="h-7 cursor-pointer rounded-md border px-2.5 text-xs font-medium"
                        style={{
                          backgroundColor: 'var(--fl-surface-low)',
                          borderColor: 'var(--fl-border)',
                          color: 'var(--fl-text)',
                        }}
                      >
                        Activate
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => onCustomizeProfile(profile.id)}
                      className="h-7 cursor-pointer rounded-md border px-2.5 text-xs font-medium"
                      style={{
                        backgroundColor: 'var(--fl-surface-elevated)',
                        borderColor: 'var(--fl-border)',
                        color: 'var(--fl-text-secondary)',
                      }}
                    >
                      Customize
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* One-Click Quick Presets */}
      <section aria-labelledby="fl-presets-heading" className="flex flex-col gap-3">
        <h2 id="fl-presets-heading" className="text-base font-semibold">
          One-Click Quick Presets
        </h2>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {[
            {
              profile: justVideoProfile,
              title: 'Just the video',
              description:
                'Strips comments, sidebar recommendations, Shorts/Reels, and end-screens around video players.',
            },
            {
              profile: noNumbersProfile,
              title: 'No numbers',
              description:
                'Hides likes, upvotes, view counts, reposts, and follower counts across all 7 sites.',
            },
          ].map(({ profile, title, description }) => {
            if (!profile) return null;
            const isActive = effectiveProfileId === profile.id;
            const count = countEnabledSwitches(profile);
            const labelId = `fl-preset-label-${profile.id}`;
            return (
              <div
                key={profile.id}
                className="flex items-start justify-between gap-4 rounded-md border p-4"
                style={{
                  backgroundColor: 'var(--fl-surface)',
                  borderColor: isActive
                    ? 'var(--fl-accent-border)'
                    : 'var(--fl-border)',
                }}
              >
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span id={labelId} className="text-sm font-semibold">
                      {title}
                    </span>
                    <span
                      className="tabular-nums font-mono text-[11px]"
                      style={{ color: 'var(--fl-text-muted)' }}
                    >
                      {count} rules
                    </span>
                    <button
                      type="button"
                      onClick={() => onCustomizeProfile(profile.id)}
                      className="cursor-pointer text-xs underline underline-offset-2"
                      style={{ color: 'var(--fl-text-muted)' }}
                    >
                      Edit rules
                    </button>
                  </div>
                  <p
                    className="text-xs leading-relaxed"
                    style={{ color: 'var(--fl-text-muted)' }}
                  >
                    {description}
                  </p>
                </div>

                <Switch
                  size="md"
                  checked={isActive}
                  aria-labelledby={labelId}
                  onChange={(next) =>
                    void onActivateProfile(
                      next ? profile.id : BUILT_IN_PROFILE_IDS.DEFAULT,
                    )
                  }
                />
              </div>
            );
          })}
        </div>
      </section>

      {/* Custom Context Profiles */}
      <section aria-labelledby="fl-custom-heading" className="flex flex-col gap-3">
        <h2 id="fl-custom-heading" className="text-base font-semibold">
          Custom Context Profiles
        </h2>

        {customProfiles.length === 0 ? (
          <div
            className="rounded-md border border-dashed p-6 text-center text-xs"
            style={{
              backgroundColor: 'var(--fl-surface)',
              borderColor: 'var(--fl-border)',
              color: 'var(--fl-text-muted)',
            }}
          >
            No custom profiles yet. Click &ldquo;New Profile&rdquo; to create a
            dedicated rule set for study, posting, or late-night browsing.
          </div>
        ) : (
          <div
            className="divide-y overflow-hidden rounded-md border"
            style={{
              backgroundColor: 'var(--fl-surface)',
              borderColor: 'var(--fl-border)',
            }}
          >
            {customProfiles.map((profile) => {
              const isActive = effectiveProfileId === profile.id;
              const isRenaming = renamingId === profile.id;
              const isConfirmingDelete = confirmDeleteId === profile.id;
              const count = countEnabledSwitches(profile);
              const modSummary = summarizeModifiers(profile);
              const boundCount = scheduleCountFor(profile.id);

              return (
                <div
                  key={profile.id}
                  className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5"
                  style={{ borderColor: 'var(--fl-border)' }}
                >
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
                    {isRenaming ? (
                      <form
                        className="flex items-center gap-1.5"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleRenameSubmit(profile);
                        }}
                      >
                        <input
                          type="text"
                          value={renameValue}
                          onChange={(e) => setRenameValue(e.target.value)}
                          aria-label={`Rename ${profile.name}`}
                          className="h-7 rounded border px-2 text-xs"
                          style={{
                            backgroundColor: 'var(--fl-surface-low)',
                            borderColor: 'var(--fl-accent-border)',
                            color: 'var(--fl-text)',
                          }}
                          autoFocus
                        />
                        <button
                          type="submit"
                          aria-label="Save name"
                          className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded border"
                          style={{
                            backgroundColor: 'var(--fl-accent-subtle)',
                            borderColor: 'var(--fl-accent-border)',
                            color: 'var(--fl-accent)',
                          }}
                        >
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          aria-label="Cancel rename"
                          onClick={() => {
                            setRenamingId(null);
                            setRenameValue('');
                          }}
                          className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded border"
                          style={{
                            backgroundColor: 'var(--fl-surface-low)',
                            borderColor: 'var(--fl-border)',
                            color: 'var(--fl-text-muted)',
                          }}
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </form>
                    ) : (
                      <span className="text-[13px] font-medium">
                        {profile.name}
                      </span>
                    )}

                    <span
                      className="rounded border px-1.5 py-0.5 font-mono text-[10px]"
                      style={{
                        backgroundColor: 'var(--fl-surface-elevated)',
                        borderColor: 'var(--fl-border)',
                        color: 'var(--fl-text-muted)',
                      }}
                    >
                      {profile.baseMode === 'CREATOR' ? 'Creator' : 'User'}
                    </span>

                    {boundCount > 0 ? (
                      <span
                        className="rounded border px-1.5 py-0.5 font-mono text-[10px]"
                        style={{
                          backgroundColor: 'var(--fl-accent-subtle)',
                          borderColor: 'var(--fl-accent-border)',
                          color: 'var(--fl-accent)',
                        }}
                      >
                        {boundCount} schedule{boundCount > 1 ? 's' : ''}
                      </span>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <span
                      className="tabular-nums font-mono text-xs"
                      style={{ color: 'var(--fl-text-muted)' }}
                    >
                      {count} switches{modSummary ? ` · ${modSummary}` : ''}
                    </span>

                    <div className="flex items-center gap-1.5">
                      {isActive ? (
                        <span
                          className="inline-flex h-7 items-center rounded border px-2 font-mono text-[11px] font-medium"
                          style={{
                            backgroundColor: 'var(--fl-accent-subtle)',
                            borderColor: 'var(--fl-accent-border)',
                            color: 'var(--fl-accent)',
                          }}
                        >
                          Active
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void onActivateProfile(profile.id)}
                          className="h-7 cursor-pointer rounded border px-2.5 text-xs font-medium"
                          style={{
                            backgroundColor: 'var(--fl-surface-low)',
                            borderColor: 'var(--fl-border)',
                            color: 'var(--fl-text)',
                          }}
                        >
                          Activate
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onCustomizeProfile(profile.id)}
                        className="h-7 cursor-pointer rounded border px-2.5 text-xs font-medium"
                        style={{
                          backgroundColor: 'var(--fl-surface-low)',
                          borderColor: 'var(--fl-border)',
                          color: 'var(--fl-text-secondary)',
                        }}
                      >
                        Customize
                      </button>

                      <button
                        type="button"
                        aria-label={`Clone ${profile.name}`}
                        title="Clone"
                        onClick={() => void onCloneProfile(profile)}
                        className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded border"
                        style={{
                          backgroundColor: 'var(--fl-surface-low)',
                          borderColor: 'var(--fl-border)',
                          color: 'var(--fl-text-muted)',
                        }}
                      >
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>

                      <button
                        type="button"
                        aria-label={`Rename ${profile.name}`}
                        title="Rename"
                        onClick={() => {
                          setRenamingId(profile.id);
                          setRenameValue(profile.name);
                          setConfirmDeleteId(null);
                        }}
                        className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded border"
                        style={{
                          backgroundColor: 'var(--fl-surface-low)',
                          borderColor: 'var(--fl-border)',
                          color: 'var(--fl-text-muted)',
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>

                      {isConfirmingDelete ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteId(null);
                              void onDeleteProfile(profile.id);
                            }}
                            className="h-7 cursor-pointer rounded border px-2 text-xs font-semibold"
                            style={{
                              backgroundColor: 'var(--fl-error-subtle)',
                              borderColor: 'var(--fl-error-border)',
                              color: 'var(--fl-error)',
                            }}
                          >
                            Confirm Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="h-7 cursor-pointer rounded border px-2 text-xs"
                            style={{
                              backgroundColor: 'var(--fl-surface-low)',
                              borderColor: 'var(--fl-border)',
                              color: 'var(--fl-text-muted)',
                            }}
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          aria-label={`Delete ${profile.name}`}
                          title="Delete"
                          onClick={() => setConfirmDeleteId(profile.id)}
                          className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded border"
                          style={{
                            backgroundColor: 'var(--fl-surface-low)',
                            borderColor: 'var(--fl-border)',
                            color: 'var(--fl-text-muted)',
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
