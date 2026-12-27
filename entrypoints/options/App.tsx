import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  Crosshair,
  Layers,
  LayoutGrid,
  Lock,
  Settings,
  Shield,
  ShieldBan,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { browser, type Browser } from 'wxt/browser';
import {
  BG_POMODORO_STATE_KEY,
  BG_SITE_UNLOCKS_KEY,
} from '../../src/background/constants.ts';
import { FrictionUnlockModal } from '../../src/components/FrictionUnlockModal.tsx';
import { onBroadcastEvent, sendRequest } from '../../src/messaging/bus.ts';
import {
  BUILT_IN_PROFILE_IDS,
  createDefaultAdultContentConfig,
  createDefaultBlockedPageAppearance,
  createDefaultEmailAlertLog,
  createDefaultEmailMonitorConfig,
  createDefaultIncognitoBlockingConfig,
  createDefaultPiiLeakLog,
  createDefaultPiiMonitorConfig,
  createDefaultPomodoroConfig,
  createDefaultPomodoroRuntimeState,
  createDefaultSiteAccessConfig,
  createDefaultTamperLog,
  createDefaultTamperProtectionConfig,
  createDefaultThreatLog,
  createDefaultThreatProtectionConfig,
  createDefaultTrackingMonitorConfig,
  createDefaultWhitelistOnlyModeConfig,
} from '../../src/storage/defaults.ts';
import {
  storageStore as defaultStorageStore,
  type StorageStore,
} from '../../src/storage/store.ts';
import { createAllOffPlatformRules } from '../../src/storage/switchRegistry.ts';
import type {
  AdultContentConfig,
  AnalyticsMap,
  AppMode,
  BlockedPageAppearance,
  ContextProfile,
  CustomBlockEntry,
  DomainExceptionEntry,
  EffectiveState,
  EmailAlertLog,
  EmailMonitorConfig,
  PiiLeakLog,
  PiiMonitorConfig,
  FocusLayerExportV1,
  FocusSchedule,
  GlobalSettings,
  IncognitoBlockingConfig,
  IntentionalityConfig,
  KeywordFilter,
  PlatformId,
  PomodoroConfig,
  SyncStatusSnapshot,
  TamperLog,
  TamperProtectionConfig,
  ThreatLog,
  ThreatProtectionConfig,
  TrackerLogMap,
  TrackingMonitorConfig,
  VisualModifierKey,
  WebUsageMap,
  WhitelistEntry,
  ZappedElement,
} from '../../src/types/index.ts';
import { BackupSettingsTab } from './components/BackupSettingsTab.tsx';
import { BlocklistTab } from './components/BlocklistTab.tsx';
import { ControlsTab } from './components/ControlsTab.tsx';
import { FrictionLocksTab } from './components/FrictionLocksTab.tsx';
import { ProfilesTab } from './components/ProfilesTab.tsx';
import { ReportsTab } from './components/ReportsTab.tsx';
import { RulesZapperTab } from './components/RulesZapperTab.tsx';
import { SchedulesLimitsTab } from './components/SchedulesLimitsTab.tsx';
import { SecurityDashboardTab } from './components/SecurityDashboardTab.tsx';
import {
  OPTIONS_TABS,
  PLATFORM_DISPLAY_NAMES,
  resolveTabFromHash,
  type OptionsTabId,
  type RulesSubSection,
} from './tabs.ts';

export interface CreateProfileInput {
  name: string;
  baseMode: AppMode;
  startFrom?: 'scratch' | 'clone';
  cloneFromId?: string;
  initialVisualModifiers?: Partial<ContextProfile['visualModifiers']>;
  initialRules?: Partial<Record<PlatformId, string[]>>;
  activateAfterCreate?: boolean;
  openControlsAfterCreate?: boolean;
}
export interface OptionsAppProps {
  storageStore?: StorageStore;
  now?: () => Date;
}

interface OptionsNotice {
  kind: 'error' | 'warning' | 'success';
  message: string;
  isFrictionLock?: boolean;
}

interface UnlockModalState {
  open: boolean;
  actionLabel?: string;
  initialView?: 'default' | 'pin_recovery';
  retry?: () => Promise<void>;
  cancelMessage?: string;
}

const DEFAULT_NOW = (): Date => new Date();

function getTabIcon(id: OptionsTabId) {
  switch (id) {
    case 'controls':
      return SlidersHorizontal;
    case 'profiles':
      return LayoutGrid;
    case 'blocklist':
      return ShieldBan;
    case 'keywords':
      return Crosshair;
    case 'schedules':
      return Clock;
    case 'friction':
      return Lock;
    case 'security':
      return Shield;
    case 'reports':
      return BarChart3;
    case 'settings':
      return Settings;
  }
}

function resolveScrollTargetId(rawHash: string): string | null {
  const clean = rawHash.replace(/^#/, '').trim().toLowerCase();
  if (
    clean === 'tracking' ||
    clean === 'threats' ||
    clean === 'email' ||
    clean === 'pii' ||
    clean === 'incognito' ||
    clean === 'tamper' ||
    clean === 'sync'
  ) {
    return clean;
  }
  if (clean === 'private') {
    return 'incognito';
  }
  if (clean === 'uninstall') {
    return 'tamper';
  }
  if (clean === 'cloud') {
    return 'sync';
  }
  return null;
}

export function OptionsApp({
  storageStore = defaultStorageStore,
  now = DEFAULT_NOW,
}: OptionsAppProps = {}) {
  const editingSelectId = useId();
  const nowRef = useRef(now);
  nowRef.current = now;
  const snapshotEpochRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const initialRoute = resolveTabFromHash(
    typeof window !== 'undefined' ? window.location.hash : '',
  );

  const [activeTab, setActiveTab] = useState<OptionsTabId>(initialRoute.tab);
  const [pendingScrollId, setPendingScrollId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return resolveScrollTargetId(window.location.hash);
  });
  const [rulesSubSection, setRulesSubSection] = useState<RulesSubSection>(
    initialRoute.subSection ?? 'all',
  );
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<GlobalSettings | null>(null);
  const [profiles, setProfiles] = useState<Record<string, ContextProfile>>({});
  const [schedules, setSchedules] = useState<FocusSchedule[]>([]);
  const [keywords, setKeywords] = useState<KeywordFilter[]>([]);
  const [whitelist, setWhitelist] = useState<WhitelistEntry[]>([]);
  const [zapped, setZapped] = useState<ZappedElement[]>([]);
  const [blocklist, setBlocklist] = useState<CustomBlockEntry[]>([]);
  const [domainExceptions, setDomainExceptions] = useState<
    DomainExceptionEntry[]
  >([]);
  const [analytics, setAnalytics] = useState<AnalyticsMap>({});
  const [webUsage, setWebUsage] = useState<WebUsageMap>({});
  const [trackerLog, setTrackerLog] = useState<TrackerLogMap>({});
  const [threatLog, setThreatLog] = useState<ThreatLog>(() =>
    createDefaultThreatLog(),
  );
  const [emailAlertLog, setEmailAlertLog] = useState<EmailAlertLog>(() =>
    createDefaultEmailAlertLog(),
  );
  const [piiLeakLog, setPiiLeakLog] = useState<PiiLeakLog>(() =>
    createDefaultPiiLeakLog(),
  );
  const [tamperLog, setTamperLog] = useState<TamperLog>(() =>
    createDefaultTamperLog(),
  );
  const [syncStatus, setSyncStatus] = useState<SyncStatusSnapshot | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [incognitoAllowed, setIncognitoAllowed] = useState(false);
  const [effectiveState, setEffectiveState] = useState<EffectiveState | null>(
    null,
  );
  const [storageBytes, setStorageBytes] = useState(0);
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const lastEffectiveProfileIdRef = useRef<string | null>(null);
  const [notice, setNotice] = useState<OptionsNotice | null>(null);
  const [unlockModal, setUnlockModal] = useState<UnlockModalState>({
    open: false,
  });

  const showNotice = useCallback((next: OptionsNotice) => {
    setNotice(next);
  }, []);

  const showError = useCallback(
    (message: string, errorCode?: string) => {
      showNotice({
        kind: errorCode === 'LOCKED_BY_FRICTION' ? 'warning' : 'error',
        message,
        isFrictionLock: errorCode === 'LOCKED_BY_FRICTION',
      });
    },
    [showNotice],
  );

  const loadSnapshot = useCallback(async () => {
    const epoch = ++snapshotEpochRef.current;
    const currentNow = nowRef.current();
    const [
      nextSettings,
      nextProfiles,
      nextSchedules,
      nextKeywords,
      nextWhitelist,
      nextZapped,
      nextBlocklist,
      nextDomainExceptions,
      nextAnalytics,
      nextWebUsage,
      nextTrackerLog,
      nextThreatLog,
      nextEmailAlertLog,
      nextPiiLeakLog,
      nextTamperLog,
    ] = await Promise.all([
      storageStore.getSettings(),
      storageStore.getProfiles(),
      storageStore.getSchedules(),
      storageStore.getKeywords(),
      storageStore.getWhitelist(),
      storageStore.getZappedElements(),
      storageStore.getBlocklist(),
      storageStore.getDomainExceptions(),
      storageStore.getAnalytics(),
      storageStore.getWebUsage(),
      storageStore.getTrackerLog(),
      storageStore.getThreatLog(),
      storageStore.getEmailAlertLog(),
      storageStore.getPiiLeakLog(),
      storageStore.getTamperLog(),
    ]);

    const effectiveRes = await sendRequest('GET_EFFECTIVE_STATE', {});
    const nextEffective = effectiveRes.ok
      ? effectiveRes.data
      : await storageStore.getEffectiveState({ now: currentNow });

    if (!mountedRef.current || epoch !== snapshotEpochRef.current) {
      return;
    }

    setSettings(nextSettings);
    setProfiles(nextProfiles);
    setSchedules(nextSchedules);
    setKeywords(nextKeywords);
    setWhitelist(nextWhitelist);
    setZapped(nextZapped);
    setBlocklist(nextBlocklist);
    setDomainExceptions(nextDomainExceptions);
    setAnalytics(nextAnalytics);
    setWebUsage(nextWebUsage);
    setTrackerLog(nextTrackerLog);
    setThreatLog(nextThreatLog);
    setEmailAlertLog(nextEmailAlertLog);
    setPiiLeakLog(nextPiiLeakLog);
    setTamperLog(nextTamperLog);
    setEffectiveState(nextEffective);

    const nextActiveId = nextEffective.effectiveProfileId;
    setEditingProfileId((prev) => {
      if (nextEffective.isFrictionLocked) {
        return nextActiveId;
      }
      if (
        prev === null ||
        !Object.prototype.hasOwnProperty.call(nextProfiles, prev) ||
        prev === lastEffectiveProfileIdRef.current
      ) {
        return nextActiveId;
      }
      return prev;
    });
    lastEffectiveProfileIdRef.current = nextActiveId;

    try {
      const serialized = JSON.stringify({
        nextSettings,
        nextProfiles,
        nextSchedules,
        nextKeywords,
        nextWhitelist,
        nextZapped,
        nextBlocklist,
        nextDomainExceptions,
        nextAnalytics,
        nextWebUsage,
        nextTrackerLog,
        nextThreatLog,
        nextEmailAlertLog,
        nextPiiLeakLog,
        nextTamperLog,
      });
      setStorageBytes(serialized.length);
    } catch {
      setStorageBytes(0);
    }
  }, [storageStore]);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        await loadSnapshot();
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    const unsubState = onBroadcastEvent('STATE_UPDATED', ({ effectiveState: next }) => {
      if (cancelled) return;
      setEffectiveState(next);
      void loadSnapshot();
    });

    const handleStorageChanged = (
      changes: Record<string, Browser.storage.StorageChange>,
      areaName: string,
    ) => {
      if (areaName !== 'local' || cancelled) return;
      const relevant = Object.keys(changes).some(
        (key) =>
          key === BG_SITE_UNLOCKS_KEY ||
          key === BG_POMODORO_STATE_KEY ||
          key.startsWith('fl:'),
      );
      if (!relevant) return;
      void loadSnapshot();
    };
    browser.storage.onChanged.addListener(handleStorageChanged);

    const handleHashChange = () => {
      const clean = window.location.hash.replace(/^#/, '').trim().toLowerCase();
      const resolved = resolveTabFromHash(clean);
      setActiveTab(resolved.tab);
      if (resolved.subSection) {
        setRulesSubSection(resolved.subSection);
      }
      setPendingScrollId(resolveScrollTargetId(clean));
    };
    window.addEventListener('hashchange', handleHashChange);

    return () => {
      cancelled = true;
      unsubState();
      browser.storage.onChanged.removeListener(handleStorageChanged);
      window.removeEventListener('hashchange', handleHashChange);
    };
  }, [loadSnapshot]);

  const navigateTab = (tabId: OptionsTabId) => {
    const def = OPTIONS_TABS.find((t) => t.id === tabId);
    setActiveTab(tabId);
    if (tabId === 'keywords') {
      setRulesSubSection('all');
    }
    if (def && typeof window !== 'undefined') {
      window.history.replaceState(null, '', `#${def.hash}`);
    }
  };

  const navigateToHash = (rawHash: string) => {
    const clean = rawHash.replace(/^#/, '').trim().toLowerCase();
    const resolved = resolveTabFromHash(clean);
    setActiveTab(resolved.tab);
    if (resolved.subSection) {
      setRulesSubSection(resolved.subSection);
    } else if (resolved.tab === 'keywords') {
      setRulesSubSection('all');
    }
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', `#${clean}`);
    }
    setPendingScrollId(resolveScrollTargetId(clean));
  };

  useEffect(() => {
    if (loading || !pendingScrollId || typeof document === 'undefined') return;
    const el = document.getElementById(pendingScrollId);
    if (el) {
      if (typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      setPendingScrollId(null);
    }
  }, [loading, activeTab, pendingScrollId]);

  const openFrictionGate = useCallback(
    (opts: {
      actionLabel?: string;
      initialView?: 'default' | 'pin_recovery';
      cancelMessage?: string;
      retry?: () => Promise<void>;
    }) => {
      setUnlockModal({
        open: true,
        actionLabel: opts.actionLabel,
        initialView: opts.initialView,
        cancelMessage: opts.cancelMessage,
        retry: opts.retry,
      });
    },
    [],
  );

  const handleActivateProfile = async (
    profileId: string,
    opts?: { displayName?: string; onActivated?: () => void },
  ): Promise<boolean> => {
    setNotice(null);
    const label = opts?.displayName ?? profiles[profileId]?.name ?? profileId;
    const res = await sendRequest('ACTIVATE_PROFILE', { profileId });
    if (!res.ok) {
      if (res.error === 'LOCKED_BY_FRICTION') {
        openFrictionGate({
          actionLabel: `Switch to "${label}"`,
          cancelMessage: res.message,
          retry: async () => {
            await handleActivateProfile(profileId, opts);
          },
        });
        return false;
      }
      showError(res.message, res.error);
      return false;
    }
    setEditingProfileId(profileId);
    await loadSnapshot();
    showNotice({
      kind: 'success',
      message: `Activated profile "${label}".`,
    });
    opts?.onActivated?.();
    return true;
  };

  const handleToggleRule = async (
    profileId: string,
    platform: PlatformId,
    ruleKey: string,
    enabled: boolean,
  ) => {
    setNotice(null);
    const res = await sendRequest('UPDATE_RULE', {
      profileId,
      platform,
      ruleKey,
      enabled,
    });
    if (!res.ok) {
      if (res.error === 'LOCKED_BY_FRICTION') {
        openFrictionGate({
          actionLabel: `Disable ${ruleKey.replace(/_/g, ' ')} on ${PLATFORM_DISPLAY_NAMES[platform]}`,
          cancelMessage: res.message,
          retry: async () => {
            await handleToggleRule(profileId, platform, ruleKey, enabled);
          },
        });
        return;
      }
      showError(res.message, res.error);
      return;
    }
    await loadSnapshot();
  };

  const handleUpsertProfile = async (
    updated: ContextProfile,
    successMessage?: string,
  ): Promise<boolean> => {
    setNotice(null);
    const res = await sendRequest('UPSERT_PROFILE', { profile: updated });
    if (!res.ok) {
      if (res.error === 'LOCKED_BY_FRICTION') {
        openFrictionGate({
          actionLabel: `Modify profile "${updated.name}"`,
          cancelMessage: res.message,
          retry: async () => {
            await handleUpsertProfile(updated, successMessage);
          },
        });
        return false;
      }
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    if (successMessage) {
      showNotice({ kind: 'success', message: successMessage });
    }
    return true;
  };

  const handleToggleVisualModifier = async (
    profile: ContextProfile,
    key: VisualModifierKey,
    enabled: boolean,
  ) => {
    await handleUpsertProfile({
      ...profile,
      visualModifiers: {
        ...profile.visualModifiers,
        [key]: enabled,
      },
      updatedAt: now().toISOString(),
    });
  };

  const handleUpdateRedirect = async (
    profile: ContextProfile,
    platform: PlatformId,
    targetPath: string,
  ) => {
    const nextRedirects = { ...profile.defaultRedirects };
    if (targetPath) {
      nextRedirects[platform] = targetPath;
    } else {
      delete nextRedirects[platform];
    }
    await handleUpsertProfile({
      ...profile,
      defaultRedirects: nextRedirects,
      updatedAt: now().toISOString(),
    });
  };

  const handleResetPlatform = async (
    profile: ContextProfile,
    platform: PlatformId,
  ) => {
    const allOff = createAllOffPlatformRules()[platform];
    await handleUpsertProfile(
      {
        ...profile,
        rules: {
          ...profile.rules,
          [platform]: allOff,
        },
        updatedAt: now().toISOString(),
      },
      `Reset ${platform} switches to OFF.`,
    );
  };

  const handleCreateProfile = async (
    input: CreateProfileInput,
  ): Promise<boolean> => {
    const startFrom = input.startFrom ?? 'clone';
    const timestamp = now().toISOString();
    const id = `custom-${crypto.randomUUID().slice(0, 8)}`;

    let visualModifiers: ContextProfile['visualModifiers'];
    let defaultRedirects: ContextProfile['defaultRedirects'];
    let rules: ContextProfile['rules'];

    if (startFrom === 'scratch') {
      visualModifiers = {
        stopAutoplay: input.initialVisualModifiers?.stopAutoplay === true,
        blurThumbnails: input.initialVisualModifiers?.blurThumbnails === true,
        grayscaleMode: input.initialVisualModifiers?.grayscaleMode === true,
      };
      defaultRedirects = {};
      rules = createAllOffPlatformRules();
      if (input.initialRules) {
        for (const [platform, ruleKeys] of Object.entries(input.initialRules) as Array<
          [PlatformId, string[] | undefined]
        >) {
          if (!ruleKeys || !rules[platform]) continue;
          for (const key of ruleKeys) {
            rules[platform][key] = true;
          }
        }
      }
    } else {
      const sourceId = input.cloneFromId ?? BUILT_IN_PROFILE_IDS.DEFAULT;
      const source =
        profiles[sourceId] ?? profiles[BUILT_IN_PROFILE_IDS.DEFAULT];
      visualModifiers = source
        ? { ...source.visualModifiers }
        : { stopAutoplay: false, blurThumbnails: false, grayscaleMode: false };
      defaultRedirects = source ? { ...source.defaultRedirects } : {};
      rules = source
        ? structuredClone(source.rules)
        : createAllOffPlatformRules();
    }

    const nextProfile: ContextProfile = {
      id,
      name: input.name,
      baseMode: input.baseMode,
      isBuiltIn: false,
      visualModifiers,
      defaultRedirects,
      rules,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    const ok = await handleUpsertProfile(
      nextProfile,
      `Created profile "${input.name}".`,
    );
    if (ok) {
      if (input.activateAfterCreate) {
        await handleActivateProfile(id, {
          displayName: input.name,
          onActivated: () => {
            if (input.openControlsAfterCreate) {
              navigateTab('controls');
            }
          },
        });
      } else if (effectiveState?.isFrictionLocked) {
        if (input.openControlsAfterCreate) {
          handleSelectEditingProfile(id, {
            navigateToControls: true,
            displayName: input.name,
          });
        }
      } else {
        setEditingProfileId(id);
        if (input.openControlsAfterCreate) {
          navigateTab('controls');
        }
      }
    }
    return ok;
  };

  const handleCloneProfile = async (source: ContextProfile) => {
    const timestamp = now().toISOString();
    const id = `custom-${crypto.randomUUID().slice(0, 8)}`;
    const copyName = `${source.name} (Copy)`;
    const ok = await handleUpsertProfile(
      {
        ...structuredClone(source),
        id,
        name: copyName,
        isBuiltIn: false,
        createdAt: timestamp,
        updatedAt: timestamp,
      },
      `Cloned "${source.name}".`,
    );
    if (ok && !effectiveState?.isFrictionLocked) {
      setEditingProfileId(id);
    }
  };

  const handleRenameProfile = async (
    profile: ContextProfile,
    nextName: string,
  ): Promise<boolean> => {
    return handleUpsertProfile(
      { ...profile, name: nextName, updatedAt: now().toISOString() },
      `Renamed profile to "${nextName}".`,
    );
  };

  const handleDeleteProfile = async (profileId: string) => {
    setNotice(null);
    const res = await sendRequest('DELETE_PROFILE', { profileId });
    if (!res.ok) {
      if (res.error === 'LOCKED_BY_FRICTION') {
        openFrictionGate({
          actionLabel: `Delete profile "${profiles[profileId]?.name ?? profileId}"`,
          cancelMessage: res.message,
          retry: async () => {
            await handleDeleteProfile(profileId);
          },
        });
        return;
      }
      showError(res.message, res.error);
      return;
    }
    if (editingProfileId === profileId) {
      setEditingProfileId(BUILT_IN_PROFILE_IDS.DEFAULT);
    }
    await loadSnapshot();
    showNotice({ kind: 'success', message: 'Profile deleted.' });
  };

  const handleSaveKeywords = async (
    next: KeywordFilter[],
  ): Promise<boolean> => {
    setNotice(null);
    const res = await sendRequest('SAVE_KEYWORDS', { keywords: next });
    if (!res.ok) {
      if (res.error === 'LOCKED_BY_FRICTION') {
        openFrictionGate({
          actionLabel: 'Update keyword filters',
          cancelMessage: res.message,
          retry: async () => {
            await handleSaveKeywords(next);
          },
        });
        return false;
      }
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    return true;
  };

  const handleSaveWhitelist = async (
    next: WhitelistEntry[],
  ): Promise<boolean> => {
    setNotice(null);
    const res = await sendRequest('SAVE_WHITELIST', { entries: next });
    if (!res.ok) {
      if (res.error === 'LOCKED_BY_FRICTION') {
        openFrictionGate({
          actionLabel: 'Update whitelist entries',
          cancelMessage: res.message,
          retry: async () => {
            await handleSaveWhitelist(next);
          },
        });
        return false;
      }
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    return true;
  };

  const handleSaveZapped = async (
    next: ZappedElement[],
  ): Promise<boolean> => {
    setNotice(null);
    const res = await sendRequest('SAVE_ZAPPED_ELEMENTS', { entries: next });
    if (!res.ok) {
      if (res.error === 'LOCKED_BY_FRICTION') {
        openFrictionGate({
          actionLabel: 'Update zapped elements',
          cancelMessage: res.message,
          retry: async () => {
            await handleSaveZapped(next);
          },
        });
        return false;
      }
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    return true;
  };

  const handleUpdateIntentionality = async (
    next: IntentionalityConfig,
  ): Promise<boolean> => {
    setNotice(null);
    const res = await sendRequest('UPDATE_INTENTIONALITY', {
      intentionality: next,
    });
    if (!res.ok) {
      if (res.error === 'LOCKED_BY_FRICTION') {
        openFrictionGate({
          actionLabel: 'Update Intentionality Prompt settings',
          cancelMessage: res.message,
          retry: async () => {
            await handleUpdateIntentionality(next);
          },
        });
        return false;
      }
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    return true;
  };

  const handleSaveBlocklist = async (
    next: CustomBlockEntry[],
  ): Promise<boolean> => {
    setNotice(null);
    const res = await sendRequest('SAVE_BLOCKLIST', { entries: next });
    if (!res.ok) {
      if (res.error === 'LOCKED_BY_FRICTION') {
        openFrictionGate({
          actionLabel: 'Modify custom blocklist',
          cancelMessage: res.message,
          retry: async () => {
            await handleSaveBlocklist(next);
          },
        });
        return false;
      }
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    showNotice({ kind: 'success', message: 'Saved custom blocklist.' });
    return true;
  };

  const handleSaveDomainExceptions = async (
    next: DomainExceptionEntry[],
  ): Promise<boolean> => {
    setNotice(null);
    const res = await sendRequest('SAVE_DOMAIN_EXCEPTIONS', { entries: next });
    if (!res.ok) {
      if (res.error === 'LOCKED_BY_FRICTION') {
        openFrictionGate({
          actionLabel: 'Modify website exceptions',
          cancelMessage: res.message,
          retry: async () => {
            await handleSaveDomainExceptions(next);
          },
        });
        return false;
      }
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    showNotice({ kind: 'success', message: 'Saved website exceptions.' });
    return true;
  };

  const handleUpdateBlockedPageAppearance = async (
    next: BlockedPageAppearance,
  ): Promise<boolean> => {
    setNotice(null);
    const res = await sendRequest('UPDATE_BLOCKED_PAGE_APPEARANCE', {
      appearance: next,
    });
    if (!res.ok) {
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    showNotice({
      kind: 'success',
      message: 'Saved blocked-page appearance.',
    });
    return true;
  };

  const handleUpdateSiteAccess = async (patch: {
    enabled?: boolean;
    passwordHash?: string | null;
    useFrictionPinFallback?: boolean;
    defaultUnlockMinutes?: number;
    allowedDurations?: number[];
  }): Promise<boolean> => {
    setNotice(null);
    const res = await sendRequest('UPDATE_SITE_ACCESS', patch);
    if (!res.ok) {
      if (res.error === 'LOCKED_BY_FRICTION') {
        openFrictionGate({
          actionLabel: 'Modify Password-Protected Website Access',
          cancelMessage: res.message,
          retry: async () => {
            await handleUpdateSiteAccess(patch);
          },
        });
        return false;
      }
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    showNotice({
      kind: 'success',
      message: 'Saved website access password settings.',
    });
    return true;
  };

  const handleUpdateWhitelistOnlyMode = async (patch: {
    enabled?: boolean;
    allowLocalhost?: boolean;
    redirectUrl?: string | null;
  }): Promise<boolean> => {
    setNotice(null);
    const res = await sendRequest('UPDATE_WHITELIST_ONLY_MODE', patch);
    if (!res.ok) {
      if (res.error === 'LOCKED_BY_FRICTION') {
        openFrictionGate({
          actionLabel: 'Modify Whitelist-Only Browsing Mode',
          cancelMessage: res.message,
          retry: async () => {
            await handleUpdateWhitelistOnlyMode(patch);
          },
        });
        return false;
      }
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    showNotice({
      kind: 'success',
      message: 'Saved Whitelist-Only Browsing Mode settings.',
    });
    return true;
  };

  const handleRefreshSyncStatus = useCallback(async () => {
    const res = await sendRequest('GET_SYNC_STATUS');
    if (res.ok && mountedRef.current) {
      setSyncStatus(res.data);
    }
  }, []);

  useEffect(() => {
    if (activeTab !== 'settings') return;
    void handleRefreshSyncStatus();
  }, [activeTab, handleRefreshSyncStatus]);

  const handleUpdateSyncConfig = async (patch: {
    enabled?: boolean;
    autoSync?: boolean;
    deviceLabel?: string;
  }): Promise<boolean> => {
    setNotice(null);
    const res = await sendRequest('UPDATE_SYNC_CONFIG', patch);
    if (!res.ok) {
      if (res.error === 'LOCKED_BY_FRICTION') {
        openFrictionGate({
          actionLabel: 'Update Cross-Device Sync settings',
          cancelMessage: res.message,
          retry: async () => {
            await handleUpdateSyncConfig(patch);
          },
        });
        return false;
      }
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    await handleRefreshSyncStatus();
    showNotice({
      kind: 'success',
      message: 'Saved Cross-Device Sync settings.',
    });
    return true;
  };

  const handleSyncPushNow = async (): Promise<boolean> => {
    setNotice(null);
    setSyncBusy(true);
    try {
      const res = await sendRequest('SYNC_PUSH_NOW');
      if (!res.ok) {
        if (res.error === 'LOCKED_BY_FRICTION') {
          openFrictionGate({
            actionLabel: 'Clear cloud backup from browser sync',
            cancelMessage: res.message,
            retry: async () => {
              await handleSyncClearRemote();
            },
          });
          return false;
        }
        showError(res.message, res.error);
        return false;
      }
      await loadSnapshot();
      await handleRefreshSyncStatus();
      showNotice({
        kind: 'success',
        message: `Uploaded backup to browser sync (${Math.max(1, Math.round(res.data.bytesUsed / 1024))} KB across ${res.data.chunkCount} chunks).`,
      });
      return true;
    } finally {
      setSyncBusy(false);
    }
  };

  const handleSyncPullNow = async (): Promise<boolean> => {
    setNotice(null);
    setSyncBusy(true);
    try {
      const res = await sendRequest('SYNC_PULL_NOW');
      if (!res.ok) {
        if (res.error === 'LOCKED_BY_FRICTION') {
          openFrictionGate({
            actionLabel: 'Pull and restore settings from browser sync',
            cancelMessage: res.message,
            retry: async () => {
              await handleSyncPullNow();
            },
          });
          return false;
        }
        showError(res.message, res.error);
        return false;
      }
      await loadSnapshot();
      await handleRefreshSyncStatus();
      showNotice({
        kind: 'success',
        message: `Restored settings from "${res.data.meta.deviceLabel}".`,
      });
      return true;
    } finally {
      setSyncBusy(false);
    }
  };

  const handleSyncClearRemote = async (): Promise<boolean> => {
    setNotice(null);
    setSyncBusy(true);
    try {
      const res = await sendRequest('SYNC_CLEAR_REMOTE');
      if (!res.ok) {
        if (res.error === 'LOCKED_BY_FRICTION') {
          openFrictionGate({
            actionLabel: 'Clear cloud backup from browser sync',
            cancelMessage: res.message,
            retry: async () => {
              await handleSyncClearRemote();
            },
          });
          return false;
        }
        showError(res.message, res.error);
        return false;
      }
      await handleRefreshSyncStatus();
      showNotice({
        kind: 'success',
        message: 'Removed FocusLayer backup from browser sync.',
      });
      return true;
    } finally {
      setSyncBusy(false);
    }
  };

  const handleOpenExtensionSettings = async (): Promise<void> => {
    const res = await sendRequest('OPEN_EXTENSION_SETTINGS');
    if (!res.ok) {
      if (res.error === 'LOCKED_BY_FRICTION') {
        openFrictionGate({
          actionLabel: 'Open browser extension settings',
          cancelMessage: res.message,
          retry: async () => {
            await handleOpenExtensionSettings();
          },
        });
        return;
      }
      showError(res.message, res.error);
      return;
    }
    if (!res.data.opened && res.data.manualHint) {
      showNotice({ kind: 'warning', message: res.data.manualHint });
    }
  };

  useEffect(() => {
    if (
      activeTab !== 'blocklist' &&
      activeTab !== 'security' &&
      activeTab !== 'friction' &&
      !settings?.adultContent?.blockIncognito &&
      !settings?.incognitoBlocking?.enabled
    ) {
      return;
    }
    let cancelled = false;
    const checkIncognitoAccess = async () => {
      let allowed = false;
      try {
        if (typeof browser.extension?.isAllowedIncognitoAccess === 'function') {
          allowed = await browser.extension.isAllowedIncognitoAccess();
        } else {
          const res = await sendRequest('GET_INCOGNITO_STATUS');
          allowed = res.ok ? res.data.allowed : false;
        }
      } catch {
        allowed = false;
      }
      if (!cancelled) {
        setIncognitoAllowed(allowed);
      }
    };
    void checkIncognitoAccess();
    const onFocus = () => {
      void checkIncognitoAccess();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void checkIncognitoAccess();
      }
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [
    activeTab,
    settings?.adultContent?.blockIncognito,
    settings?.incognitoBlocking?.enabled,
  ]);

  const handleUpdateAdultContentConfig = async (
    patch: Partial<AdultContentConfig>,
  ): Promise<boolean> => {
    setNotice(null);
    const res = await sendRequest('UPDATE_ADULT_CONTENT_CONFIG', patch);
    if (!res.ok) {
      if (res.error === 'LOCKED_BY_FRICTION') {
        openFrictionGate({
          actionLabel: 'Modify Adult Content Blocking',
          cancelMessage: res.message,
          retry: async () => {
            await handleUpdateAdultContentConfig(patch);
          },
        });
        return false;
      }
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    showNotice({
      kind: 'success',
      message: 'Saved Adult Content Blocking settings.',
    });
    return true;
  };

  const handleUpdatePomodoroConfig = async (
    patch: Partial<PomodoroConfig>,
  ): Promise<boolean> => {
    setNotice(null);
    const res = await sendRequest('UPDATE_POMODORO_CONFIG', patch);
    if (!res.ok) {
      if (res.error === 'LOCKED_BY_FRICTION') {
        openFrictionGate({
          actionLabel: 'Modify Pomodoro Timer settings',
          cancelMessage: res.message,
          retry: async () => {
            await handleUpdatePomodoroConfig(patch);
          },
        });
        return false;
      }
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    showNotice({
      kind: 'success',
      message: 'Saved Pomodoro Timer settings.',
    });
    return true;
  };

  const handlePomodoroControl = async (
    action: 'START' | 'PAUSE' | 'RESUME' | 'SKIP' | 'STOP',
    workMinutes?: number,
  ): Promise<boolean> => {
    setNotice(null);
    const res = await sendRequest('POMODORO_CONTROL', {
      action,
      ...(workMinutes !== undefined ? { workMinutes } : {}),
    });
    if (!res.ok) {
      if (res.error === 'LOCKED_BY_FRICTION') {
        openFrictionGate({
          actionLabel: 'Modify active strict Pomodoro session',
          cancelMessage: res.message,
          retry: async () => {
            await handlePomodoroControl(action, workMinutes);
          },
        });
        return false;
      }
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    return true;
  };

  const handleRevokeSiteUnlock = async (
    domain: string,
    pathPrefix?: string,
  ): Promise<boolean> => {
    setNotice(null);
    const res = await sendRequest('REVOKE_SITE_UNLOCK', {
      domain,
      ...(pathPrefix ? { pathPrefix } : {}),
    });
    if (!res.ok) {
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    showNotice({
      kind: 'success',
      message: `Re-locked ${domain}${pathPrefix ?? ''}.`,
    });
    return true;
  };

  const handleUpsertSchedule = async (
    schedule: FocusSchedule,
  ): Promise<boolean> => {
    setNotice(null);
    const res = await sendRequest('UPSERT_SCHEDULE', { schedule });
    if (!res.ok) {
      if (res.error === 'LOCKED_BY_FRICTION') {
        openFrictionGate({
          actionLabel: `Modify schedule "${schedule.name}"`,
          cancelMessage: res.message,
          retry: async () => {
            await handleUpsertSchedule(schedule);
          },
        });
        return false;
      }
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    showNotice({
      kind: 'success',
      message: `Saved schedule "${schedule.name}".`,
    });
    return true;
  };

  const handleDeleteSchedule = async (
    scheduleId: string,
  ): Promise<boolean> => {
    setNotice(null);
    const targetName =
      schedules.find((s) => s.id === scheduleId)?.name ?? 'schedule';
    const res = await sendRequest('DELETE_SCHEDULE', { scheduleId });
    if (!res.ok) {
      if (res.error === 'LOCKED_BY_FRICTION') {
        openFrictionGate({
          actionLabel: `Delete schedule "${targetName}"`,
          cancelMessage: res.message,
          retry: async () => {
            await handleDeleteSchedule(scheduleId);
          },
        });
        return false;
      }
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    showNotice({
      kind: 'success',
      message: `Deleted schedule "${targetName}".`,
    });
    return true;
  };

  const handleUpdateSiteLimit = async (
    platform: PlatformId,
    dailyLimitMinutes: number,
    enabled: boolean,
  ): Promise<boolean> => {
    setNotice(null);
    const res = await sendRequest('UPDATE_SITE_LIMIT', {
      platform,
      dailyLimitMinutes,
      enabled,
    });
    if (!res.ok) {
      if (res.error === 'LOCKED_BY_FRICTION') {
        openFrictionGate({
          actionLabel: `Update ${PLATFORM_DISPLAY_NAMES[platform]} daily limit`,
          cancelMessage: res.message,
          retry: async () => {
            await handleUpdateSiteLimit(platform, dailyLimitMinutes, enabled);
          },
        });
        return false;
      }
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    return true;
  };

  const handleUpdateFrictionLock = async (config: {
    pinHash?: string | null;
    cooldownSeconds?: number;
    phraseLockEnabled?: boolean;
  }): Promise<boolean> => {
    setNotice(null);
    const res = await sendRequest('UPDATE_FRICTION_LOCK', config);
    if (!res.ok) {
      if (res.error === 'LOCKED_BY_FRICTION') {
        openFrictionGate({
          actionLabel: 'Modify Friction Lock settings',
          cancelMessage: res.message,
          retry: async () => {
            await handleUpdateFrictionLock(config);
          },
        });
        return false;
      }
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    showNotice({
      kind: 'success',
      message: 'Friction Lock settings updated.',
    });
    return true;
  };

  const handleLockNow = async (): Promise<boolean> => {
    setNotice(null);
    const res = await sendRequest('LOCK_FRICTION_NOW');
    if (!res.ok) {
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    showNotice({
      kind: 'success',
      message: 'Friction Lock re-armed immediately.',
    });
    return true;
  };

  const handleClearAnalytics = async (): Promise<boolean> => {
    setNotice(null);
    const res = await sendRequest('CLEAR_ANALYTICS');
    if (!res.ok) {
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    showNotice({
      kind: 'success',
      message: 'Local 12-week analytics & usage history cleared.',
    });
    return true;
  };

  const handleToggleWebUsageTracking = async (
    enabled: boolean,
  ): Promise<boolean> => {
    setNotice(null);
    const res = await sendRequest('SET_WEB_USAGE_TRACKING', { enabled });
    if (!res.ok) {
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    showNotice({
      kind: 'success',
      message: enabled
        ? 'Browser-wide usage tracking enabled.'
        : 'Browser-wide usage tracking paused.',
    });
    return true;
  };

  const handleUpdateTrackingMonitorConfig = async (
    patch: Partial<TrackingMonitorConfig>,
  ): Promise<boolean> => {
    setNotice(null);
    const res = await sendRequest('UPDATE_TRACKING_MONITOR_CONFIG', patch);
    if (!res.ok) {
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    showNotice({
      kind: 'success',
      message: 'Saved Online Tracking Monitoring settings.',
    });
    return true;
  };

  const handleUpdateThreatProtectionConfig = async (
    patch: Partial<ThreatProtectionConfig>,
  ): Promise<boolean> => {
    setNotice(null);
    const res = await sendRequest('UPDATE_THREAT_PROTECTION_CONFIG', patch);
    if (!res.ok) {
      if (res.error === 'LOCKED_BY_FRICTION') {
        openFrictionGate({
          actionLabel: 'Modify Threat Protection settings',
          cancelMessage: res.message,
          retry: async () => {
            await handleUpdateThreatProtectionConfig(patch);
          },
        });
        return false;
      }
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    showNotice({
      kind: 'success',
      message: 'Saved Threat Protection settings.',
    });
    return true;
  };

  const handleDismissThreatAlerts = async (): Promise<boolean> => {
    const res = await sendRequest('DISMISS_THREAT_ALERTS');
    if (!res.ok) {
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    return true;
  };

  const handleClearThreatLog = async (): Promise<boolean> => {
    const res = await sendRequest('CLEAR_THREAT_LOG');
    if (!res.ok) {
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    showNotice({
      kind: 'success',
      message: 'Cleared blocked threat log.',
    });
    return true;
  };

  const handleUpdateEmailMonitorConfig = async (
    patch: Partial<EmailMonitorConfig>,
  ): Promise<boolean> => {
    setNotice(null);
    const res = await sendRequest('UPDATE_EMAIL_MONITOR_CONFIG', patch);
    if (!res.ok) {
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    showNotice({
      kind: 'success',
      message: 'Saved Suspicious Email Monitoring settings.',
    });
    return true;
  };

  const handleDismissEmailAlerts = async (): Promise<boolean> => {
    const res = await sendRequest('DISMISS_EMAIL_ALERTS');
    if (!res.ok) {
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    return true;
  };

  const handleClearEmailAlertLog = async (): Promise<boolean> => {
    const res = await sendRequest('CLEAR_EMAIL_ALERT_LOG');
    if (!res.ok) {
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    showNotice({
      kind: 'success',
      message: 'Cleared suspicious email alert log.',
    });
    return true;
  };

  const handleTrustEmailSenderDomain = async (
    domain: string,
  ): Promise<boolean> => {
    const res = await sendRequest('TRUST_EMAIL_SENDER_DOMAIN', { domain });
    if (!res.ok) {
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    showNotice({
      kind: 'success',
      message: `Added ${domain} to trusted email senders.`,
    });
    return true;
  };

  const handleUpdatePiiMonitorConfig = async (
    patch: Partial<Omit<PiiMonitorConfig, 'monitoredIdentities'>>,
  ): Promise<boolean> => {
    setNotice(null);
    const res = await sendRequest('UPDATE_PII_MONITOR_CONFIG', patch);
    if (!res.ok) {
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    showNotice({
      kind: 'success',
      message: 'Saved Personal Information Leak Monitoring settings.',
    });
    return true;
  };

  const handleAddMonitoredIdentity = async (
    kind: 'email' | 'phone',
    value: string,
  ): Promise<boolean> => {
    setNotice(null);
    const res = await sendRequest('ADD_MONITORED_IDENTITY', { kind, value });
    if (!res.ok) {
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    showNotice({
      kind: 'success',
      message: `Added hashed ${kind} identity for local leak monitoring.`,
    });
    return true;
  };

  const handleRemoveMonitoredIdentity = async (
    id: string,
  ): Promise<boolean> => {
    const res = await sendRequest('REMOVE_MONITORED_IDENTITY', { id });
    if (!res.ok) {
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    return true;
  };

  const handleDismissPiiAlerts = async (): Promise<boolean> => {
    const res = await sendRequest('DISMISS_PII_ALERTS');
    if (!res.ok) {
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    return true;
  };

  const handleClearPiiLeakLog = async (): Promise<boolean> => {
    const res = await sendRequest('CLEAR_PII_LEAK_LOG');
    if (!res.ok) {
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    showNotice({
      kind: 'success',
      message: 'Cleared personal information leak log.',
    });
    return true;
  };

  const handleTrustPiiDomain = async (domain: string): Promise<boolean> => {
    const res = await sendRequest('TRUST_PII_DOMAIN', { domain });
    if (!res.ok) {
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    showNotice({
      kind: 'success',
      message: `Added ${domain} to trusted PII monitoring domains.`,
    });
    return true;
  };

  const handleDismissAllSecurityAlerts = async (): Promise<boolean> => {
    const res = await sendRequest('DISMISS_ALL_SECURITY_ALERTS');
    if (!res.ok) {
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    showNotice({
      kind: 'success',
      message: 'All security alerts marked as read.',
    });
    return true;
  };

  const handleResumeFromDashboard = async (): Promise<boolean> => {
    const res = await sendRequest('SET_PAUSED', { paused: false });
    if (!res.ok) {
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    showNotice({
      kind: 'success',
      message: 'FocusLayer protection resumed.',
    });
    return true;
  };

  const handleUpdateIncognitoBlockingConfig = async (
    patch: Partial<IncognitoBlockingConfig>,
  ): Promise<boolean> => {
    setNotice(null);
    const res = await sendRequest('UPDATE_INCOGNITO_BLOCKING_CONFIG', patch);
    if (!res.ok) {
      if (res.error === 'LOCKED_BY_FRICTION') {
        openFrictionGate({
          actionLabel: 'Update Incognito-Mode Blocking',
          cancelMessage: res.message,
          retry: async () => {
            await handleUpdateIncognitoBlockingConfig(patch);
          },
        });
        return false;
      }
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    showNotice({
      kind: 'success',
      message: 'Saved Incognito-Mode Blocking settings.',
    });
    return true;
  };

  const handleUpdateTamperProtectionConfig = async (
    patch: Partial<TamperProtectionConfig>,
  ): Promise<boolean> => {
    setNotice(null);
    const res = await sendRequest('UPDATE_TAMPER_PROTECTION_CONFIG', patch);
    if (!res.ok) {
      if (res.error === 'LOCKED_BY_FRICTION') {
        openFrictionGate({
          actionLabel: 'Update Tamper Protection',
          cancelMessage: res.message,
          retry: async () => {
            await handleUpdateTamperProtectionConfig(patch);
          },
        });
        return false;
      }
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    showNotice({
      kind: 'success',
      message: 'Saved Tamper Protection settings.',
    });
    return true;
  };

  const handleClearTamperLog = async (): Promise<boolean> => {
    const res = await sendRequest('CLEAR_TAMPER_LOG');
    if (!res.ok) {
      if (res.error === 'LOCKED_BY_FRICTION') {
        openFrictionGate({
          actionLabel: 'Clear tamper attempt log',
          cancelMessage: res.message,
          retry: async () => {
            await handleClearTamperLog();
          },
        });
        return false;
      }
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    showNotice({
      kind: 'success',
      message: 'Cleared tamper attempt log.',
    });
    return true;
  };

  const handleExportJson = async (
    includeAnalytics: boolean,
  ): Promise<FocusLayerExportV1 | null> => {
    setNotice(null);
    if (includeAnalytics) {
      try {
        return await storageStore.exportConfig({
          includeAnalytics: true,
          now: now(),
        });
      } catch (err) {
        showError(err instanceof Error ? err.message : String(err));
        return null;
      }
    }
    const res = await sendRequest('EXPORT_CONFIG');
    if (!res.ok) {
      showError(res.message, res.error);
      return null;
    }
    return res.data;
  };

  const handleImportJson = async (
    payload: FocusLayerExportV1,
  ): Promise<boolean> => {
    setNotice(null);
    const res = await sendRequest('IMPORT_CONFIG', { payload });
    if (!res.ok) {
      if (res.error === 'LOCKED_BY_FRICTION') {
        openFrictionGate({
          actionLabel: 'Import JSON backup',
          cancelMessage: res.message,
          retry: async () => {
            await handleImportJson(payload);
          },
        });
        return false;
      }
      showError(res.message, res.error);
      return false;
    }
    await loadSnapshot();
    showNotice({
      kind: 'success',
      message: 'Backup imported and applied to all open tabs.',
    });
    return true;
  };

  const handleResetAllSwitchesOff = async () => {
    const profile =
      profiles[effectiveState?.effectiveProfileId ?? BUILT_IN_PROFILE_IDS.DEFAULT];
    if (!profile) return;
    await handleUpsertProfile(
      {
        ...profile,
        visualModifiers: {
          stopAutoplay: false,
          blurThumbnails: false,
          grayscaleMode: false,
        },
        rules: createAllOffPlatformRules(),
        updatedAt: now().toISOString(),
      },
      'All switches and visual modifiers turned OFF.',
    );
  };

  const handleResetAllSettings = async () => {
    setNotice(null);
    const res = await sendRequest('RESET_ALL_SETTINGS');
    if (!res.ok) {
      if (res.error === 'LOCKED_BY_FRICTION') {
        openFrictionGate({
          actionLabel: 'Reset all settings to defaults',
          cancelMessage: res.message,
          retry: async () => {
            await handleResetAllSettings();
          },
        });
        return;
      }
      showError(res.message, res.error);
      return;
    }
    setEditingProfileId(BUILT_IN_PROFILE_IDS.DEFAULT);
    await loadSnapshot();
    showNotice({
      kind: 'success',
      message: 'All FocusLayer settings restored to defaults.',
    });
  };

  const activeProfileIdResolved =
    effectiveState?.effectiveProfileId ?? BUILT_IN_PROFILE_IDS.DEFAULT;
  const editingProfile =
    (editingProfileId !== null ? profiles[editingProfileId] : undefined) ??
    profiles[activeProfileIdResolved] ??
    profiles[BUILT_IN_PROFILE_IDS.DEFAULT];
  const isEditingActiveProfile = editingProfile?.id === activeProfileIdResolved;
  const activeProfileName =
    profiles[activeProfileIdResolved]?.name ?? activeProfileIdResolved;

  const handleSelectEditingProfile = (
    nextId: string,
    opts?: { navigateToControls?: boolean; displayName?: string },
  ) => {
    if (
      effectiveState?.isFrictionLocked &&
      nextId !== effectiveState.effectiveProfileId
    ) {
      const targetName = opts?.displayName ?? profiles[nextId]?.name ?? nextId;
      openFrictionGate({
        actionLabel: `Switch editing profile to "${targetName}"`,
        cancelMessage:
          'Unlock Friction Lock before editing a different profile.',
        retry: async () => {
          setEditingProfileId(nextId);
          if (opts?.navigateToControls) {
            navigateTab('controls');
          }
        },
      });
      return;
    }
    setEditingProfileId(nextId);
    if (opts?.navigateToControls) {
      navigateTab('controls');
    }
  };

  return (
    <div
      className="flex min-h-screen"
      style={{
        backgroundColor: 'var(--fl-bg)',
        color: 'var(--fl-text)',
      }}
    >
      {/* Left Sidebar */}
      <aside
        className="sticky top-0 flex h-screen w-60 shrink-0 flex-col justify-between border-r"
        style={{
          backgroundColor: 'var(--fl-surface-low)',
          borderColor: 'var(--fl-border)',
        }}
      >
        <div className="flex flex-col">
          {/* Brand */}
          <div
            className="flex h-14 items-center justify-between gap-2 border-b px-4"
            style={{ borderColor: 'var(--fl-border)' }}
          >
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="text-sm font-semibold tracking-tight">
                FocusLayer
              </span>
            </div>
            <span
              className="rounded border px-1.5 py-0.5 font-mono text-[10px]"
              style={{
                backgroundColor: 'var(--fl-surface)',
                borderColor: 'var(--fl-border)',
                color: 'var(--fl-text-muted)',
              }}
            >
              LOCAL ONLY
            </span>
          </div>

          {/* Nav Links */}
          <nav
            aria-label="Dashboard Navigation"
            className="flex flex-col gap-1 p-3"
          >
            {OPTIONS_TABS.map((tab) => {
              const Icon = getTabIcon(tab.id);
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => navigateTab(tab.id)}
                  className="relative flex w-full cursor-pointer items-center gap-2.5 rounded-md px-3 py-2 text-left text-xs font-medium transition-colors"
                  style={{
                    backgroundColor: isActive
                      ? 'var(--fl-surface-hover)'
                      : 'transparent',
                    color: isActive ? 'var(--fl-text)' : 'var(--fl-text-muted)',
                  }}
                >
                  {isActive ? (
                    <span
                      aria-hidden="true"
                      className="absolute bottom-1.5 left-0 top-1.5 w-0.5 rounded-full"
                      style={{ backgroundColor: 'var(--fl-accent)' }}
                    />
                  ) : null}
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 truncate">{tab.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Editing Profile Switcher */}
        <div
          className="border-t p-3"
          style={{ borderColor: 'var(--fl-border)' }}
        >
          <div
            className="flex flex-col gap-1.5 rounded-md border p-3"
            style={{
              backgroundColor: 'var(--fl-surface)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5">
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{
                    backgroundColor: isEditingActiveProfile
                      ? 'var(--fl-accent)'
                      : 'var(--fl-warning)',
                  }}
                  aria-hidden="true"
                />
                <label
                  htmlFor={editingSelectId}
                  className="font-mono text-[10px] uppercase tracking-wider"
                  style={{ color: 'var(--fl-text-muted)' }}
                >
                  Editing profile
                </label>
              </div>
              {effectiveState?.isFrictionLocked ? (
                <Lock
                  className="h-3 w-3 shrink-0"
                  style={{ color: 'var(--fl-warning)' }}
                  aria-label="Locked to active profile"
                />
              ) : null}
            </div>
            <select
              id={editingSelectId}
              value={editingProfile?.id ?? BUILT_IN_PROFILE_IDS.DEFAULT}
              onChange={(e) => handleSelectEditingProfile(e.target.value)}
              className="h-7 w-full cursor-pointer rounded border px-1.5 text-xs font-medium"
              style={{
                backgroundColor: 'var(--fl-surface-low)',
                borderColor: 'var(--fl-border)',
                color: 'var(--fl-text)',
              }}
            >
              {Object.values(profiles).map((profile) => {
                const isActive = profile.id === activeProfileIdResolved;
                return (
                  <option key={profile.id} value={profile.id}>
                    {isActive ? `${profile.name} (Active)` : profile.name}
                  </option>
                );
              })}
            </select>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="min-w-0 flex-1">
        <div className="mx-auto flex max-w-4xl flex-col gap-6 px-8 py-8">
          {/* Status / Error Banner */}
          {notice ? (
            <div
              role={notice.kind === 'success' ? 'status' : 'alert'}
              className="flex items-center justify-between gap-3 rounded-md border px-3.5 py-2.5 text-xs"
              style={{
                backgroundColor:
                  notice.kind === 'success'
                    ? 'var(--fl-accent-subtle)'
                    : notice.kind === 'warning'
                      ? 'var(--fl-warning-subtle)'
                      : 'var(--fl-error-subtle)',
                borderColor:
                  notice.kind === 'success'
                    ? 'var(--fl-accent-border)'
                    : notice.kind === 'warning'
                      ? 'var(--fl-warning-border)'
                      : 'var(--fl-error-border)',
                color:
                  notice.kind === 'success'
                    ? 'var(--fl-accent)'
                    : notice.kind === 'warning'
                      ? 'var(--fl-warning)'
                      : 'var(--fl-error)',
              }}
            >
              <div className="flex items-center gap-2">
                {notice.kind === 'success' ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span>{notice.message}</span>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {notice.isFrictionLock ? (
                  <button
                    type="button"
                    onClick={() =>
                      openFrictionGate({
                        actionLabel: 'Unlock settings for 10 minutes',
                      })
                    }
                    className="cursor-pointer font-semibold underline underline-offset-2"
                  >
                    Unlock Now
                  </button>
                ) : null}
                <button
                  type="button"
                  aria-label="Dismiss message"
                  onClick={() => setNotice(null)}
                  className="cursor-pointer opacity-75 hover:opacity-100"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          ) : null}

          {loading || !settings || !effectiveState || !editingProfile ? (
            <div
              className="rounded-md border p-8 text-center text-sm"
              style={{
                backgroundColor: 'var(--fl-surface)',
                borderColor: 'var(--fl-border)',
                color: 'var(--fl-text-muted)',
              }}
            >
              Loading FocusLayer settings…
            </div>
          ) : activeTab === 'controls' ? (
            <ControlsTab
              profile={editingProfile}
              isProfileActive={
                effectiveState.effectiveProfileId === editingProfile.id
              }
              activeProfileName={activeProfileName}
              onEditActiveProfile={() =>
                setEditingProfileId(effectiveState.effectiveProfileId)
              }
              onActivateProfile={async (id) => {
                await handleActivateProfile(id);
              }}
              onToggleRule={handleToggleRule}
              onToggleVisualModifier={handleToggleVisualModifier}
              onUpdateRedirect={handleUpdateRedirect}
              onResetPlatform={handleResetPlatform}
            />
          ) : activeTab === 'profiles' ? (
            <ProfilesTab
              profiles={profiles}
              schedules={schedules}
              activeProfileId={effectiveState.activeProfileId}
              effectiveProfileId={effectiveState.effectiveProfileId}
              onActivateProfile={async (id) => {
                await handleActivateProfile(id);
              }}
              onCustomizeProfile={(profileId) =>
                handleSelectEditingProfile(profileId, {
                  navigateToControls: true,
                })
              }
              onCreateProfile={handleCreateProfile}
              onCloneProfile={handleCloneProfile}
              onRenameProfile={handleRenameProfile}
              onDeleteProfile={handleDeleteProfile}
            />
          ) : activeTab === 'blocklist' ? (
            <BlocklistTab
              blocklist={blocklist}
              domainExceptions={domainExceptions}
              blockedPageAppearance={
                settings.blockedPageAppearance ??
                createDefaultBlockedPageAppearance()
              }
              siteAccess={
                settings.siteAccess ?? createDefaultSiteAccessConfig()
              }
              whitelistOnlyMode={
                settings.whitelistOnlyMode ??
                createDefaultWhitelistOnlyModeConfig()
              }
              adultContent={
                settings.adultContent ?? createDefaultAdultContentConfig()
              }
              frictionPinConfigured={settings.frictionLock.pinHash !== null}
              incognitoAllowed={incognitoAllowed}
              tempSiteUnlocks={effectiveState.tempSiteUnlocks ?? []}
              onSaveBlocklist={handleSaveBlocklist}
              onSaveDomainExceptions={handleSaveDomainExceptions}
              onUpdateBlockedPageAppearance={handleUpdateBlockedPageAppearance}
              onUpdateSiteAccess={handleUpdateSiteAccess}
              onUpdateWhitelistOnlyMode={handleUpdateWhitelistOnlyMode}
              onUpdateAdultContentConfig={handleUpdateAdultContentConfig}
              onOpenExtensionSettings={handleOpenExtensionSettings}
              onRevokeSiteUnlock={handleRevokeSiteUnlock}
            />
          ) : activeTab === 'keywords' ? (
            <RulesZapperTab
              key={rulesSubSection}
              keywords={keywords}
              whitelist={whitelist}
              zapped={zapped}
              initialSubSection={rulesSubSection}
              onSaveKeywords={handleSaveKeywords}
              onSaveWhitelist={handleSaveWhitelist}
              onSaveZapped={handleSaveZapped}
            />
          ) : activeTab === 'schedules' ? (
            <SchedulesLimitsTab
              schedules={schedules}
              profiles={profiles}
              limits={effectiveState.limits}
              isFrictionLocked={effectiveState.isFrictionLocked}
              pomodoroConfig={
                effectiveState.pomodoroConfig ??
                settings.pomodoro ??
                createDefaultPomodoroConfig()
              }
              pomodoroState={
                effectiveState.pomodoro ??
                createDefaultPomodoroRuntimeState(
                  settings.pomodoro?.workMinutes ?? 25,
                )
              }
              now={now}
              onUpsertSchedule={handleUpsertSchedule}
              onDeleteSchedule={handleDeleteSchedule}
              onUpdateSiteLimit={handleUpdateSiteLimit}
              onUpdatePomodoroConfig={handleUpdatePomodoroConfig}
              onPomodoroControl={handlePomodoroControl}
            />
          ) : activeTab === 'friction' ? (
            <FrictionLocksTab
              settings={settings}
              isFrictionLocked={effectiveState.isFrictionLocked}
              incognitoBlocking={
                settings.incognitoBlocking ??
                createDefaultIncognitoBlockingConfig()
              }
              incognitoAllowed={incognitoAllowed}
              tamperProtection={
                settings.tamperProtection ??
                createDefaultTamperProtectionConfig()
              }
              tamperLog={tamperLog}
              now={now}
              onUpdateFrictionLock={handleUpdateFrictionLock}
              onUpdateIncognitoBlockingConfig={handleUpdateIncognitoBlockingConfig}
              onUpdateTamperProtectionConfig={handleUpdateTamperProtectionConfig}
              onClearTamperLog={handleClearTamperLog}
              onOpenExtensionSettings={handleOpenExtensionSettings}
              onLockNow={handleLockNow}
              onOpenUnlockModal={(opts) =>
                openFrictionGate({
                  actionLabel: opts?.actionLabel,
                  initialView: opts?.initialView,
                })
              }
            />
          ) : activeTab === 'security' ? (
            <SecurityDashboardTab
              settings={settings}
              trackerLog={trackerLog}
              threatLog={threatLog}
              emailAlertLog={emailAlertLog}
              piiLeakLog={piiLeakLog}
              webUsage={webUsage}
              incognitoAllowed={incognitoAllowed}
              now={now}
              onNavigateHash={navigateToHash}
              onResumeProtection={handleResumeFromDashboard}
              onDismissAllAlerts={handleDismissAllSecurityAlerts}
              onOpenExtensionSettings={handleOpenExtensionSettings}
              onUpdateThreatProtectionConfig={handleUpdateThreatProtectionConfig}
              onUpdatePiiMonitorConfig={handleUpdatePiiMonitorConfig}
              onUpdateEmailMonitorConfig={handleUpdateEmailMonitorConfig}
              onUpdateTrackingMonitorConfig={handleUpdateTrackingMonitorConfig}
              onUpdateAdultContentConfig={handleUpdateAdultContentConfig}
            />
          ) : activeTab === 'reports' ? (
            <ReportsTab
              analytics={analytics}
              webUsage={webUsage}
              trackerLog={trackerLog}
              threatLog={threatLog}
              emailAlertLog={emailAlertLog}
              piiLeakLog={piiLeakLog}
              trackBrowserWideUsage={settings.trackBrowserWideUsage !== false}
              trackingMonitor={
                settings.trackingMonitor ?? createDefaultTrackingMonitorConfig()
              }
              threatProtection={
                settings.threatProtection ??
                createDefaultThreatProtectionConfig()
              }
              emailMonitor={
                settings.emailMonitor ?? createDefaultEmailMonitorConfig()
              }
              piiMonitor={
                settings.piiMonitor ?? createDefaultPiiMonitorConfig()
              }
              now={now}
              onClearAnalytics={handleClearAnalytics}
              onToggleWebUsageTracking={handleToggleWebUsageTracking}
              onUpdateTrackingMonitorConfig={handleUpdateTrackingMonitorConfig}
              onUpdateThreatProtectionConfig={handleUpdateThreatProtectionConfig}
              onDismissThreatAlerts={handleDismissThreatAlerts}
              onClearThreatLog={handleClearThreatLog}
              onUpdateEmailMonitorConfig={handleUpdateEmailMonitorConfig}
              onDismissEmailAlerts={handleDismissEmailAlerts}
              onClearEmailAlertLog={handleClearEmailAlertLog}
              onTrustEmailSenderDomain={handleTrustEmailSenderDomain}
              onUpdatePiiMonitorConfig={handleUpdatePiiMonitorConfig}
              onAddMonitoredIdentity={handleAddMonitoredIdentity}
              onRemoveMonitoredIdentity={handleRemoveMonitoredIdentity}
              onDismissPiiAlerts={handleDismissPiiAlerts}
              onClearPiiLeakLog={handleClearPiiLeakLog}
              onTrustPiiDomain={handleTrustPiiDomain}
            />
          ) : (
            <BackupSettingsTab
              settings={settings}
              isFrictionLocked={effectiveState.isFrictionLocked}
              storageBytesEstimate={storageBytes}
              syncStatus={syncStatus}
              syncBusy={syncBusy}
              onUpdateIntentionality={handleUpdateIntentionality}
              onUpdateSyncConfig={handleUpdateSyncConfig}
              onSyncPushNow={handleSyncPushNow}
              onSyncPullNow={handleSyncPullNow}
              onSyncClearRemote={handleSyncClearRemote}
              onRefreshSyncStatus={handleRefreshSyncStatus}
              onExportJson={handleExportJson}
              onImportJson={handleImportJson}
              onResetAllSwitchesOff={handleResetAllSwitchesOff}
              onResetAllSettings={handleResetAllSettings}
            />
          )}
        </div>
      </main>

      {settings ? (
        <FrictionUnlockModal
          open={unlockModal.open}
          frictionLock={settings.frictionLock}
          actionLabel={unlockModal.actionLabel}
          initialView={unlockModal.initialView}
          now={now}
          onUnlocked={async () => {
            const retry = unlockModal.retry;
            setUnlockModal({ open: false });
            await loadSnapshot();
            if (retry) {
              await retry();
            } else {
              showNotice({
                kind: 'success',
                message: 'Friction Lock unlocked for 10 minutes.',
              });
            }
          }}
          onClose={() => {
            const cancelMessage = unlockModal.cancelMessage;
            setUnlockModal({ open: false });
            if (cancelMessage) {
              showError(cancelMessage, 'LOCKED_BY_FRICTION');
            }
          }}
        />
      ) : null}
    </div>
  );
}

export default OptionsApp;
