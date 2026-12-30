import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  Crosshair,
  Eye,
  Hourglass,
  Layers,
  Lock,
  MailWarning,
  Pause,
  Play,
  RotateCcw,
  Settings,
  Shield,
  ShieldAlert,
  ShieldBan,
  ShieldCheck,
  SkipForward,
  Timer,
  X,
} from 'lucide-react';
import { browser, type Browser } from 'wxt/browser';
import {
  computeEmailSecurityReport,
  computePiiLeakReport,
  computeThreatReport,
  computeWeeklySummary,
  type WeeklyAnalyticsSummary,
} from '../../src/background/analytics.ts';
import { getLocalDateKey } from '../../src/storage/defaults.ts';
import {
  BG_POMODORO_STATE_KEY,
  BG_SITE_UNLOCKS_KEY,
  resolvePlatformFromUrl,
} from '../../src/background/constants.ts';
import {
  detectPrimaryIdentifierFromUrl,
  whitelistIdentifiersMatch,
  type PageIdentity,
} from '../../src/engine/whitelist.ts';
import { FrictionUnlockModal } from '../../src/components/FrictionUnlockModal.tsx';
import { onBroadcastEvent, sendRequest } from '../../src/messaging/bus.ts';
import { BUILT_IN_PROFILE_IDS } from '../../src/storage/defaults.ts';
import {
  storageStore as defaultStorageStore,
  type StorageStore,
} from '../../src/storage/store.ts';
import {
  PLATFORM_IDS,
  type AppMode,
  type ContextProfile,
  type EffectiveState,
  type FocusSchedule,
  type GlobalSettings,
  type PlatformId,
  type TabThreatSnapshot,
  type TabTrackerSnapshot,
} from '../../src/types/index.ts';
import {
  evaluateCustomBlockForUrl,
  extractRegistrableHost,
  isHostTemporarilyUnlocked,
  isLocalhostUrl,
} from '../../src/utils/domainMatcher.ts';
import { Switch } from './components/Switch.tsx';
import {
  PLATFORM_META,
  PLATFORM_QUICK_TOGGLES,
  countActivePlatformSwitches,
  findActiveSchedule,
  formatFrictionStatus,
  formatWeeklyFooterText,
  getQuickToggleState,
  type PlatformQuickToggle,
} from './quickToggles.ts';

export interface PopupAppProps {
  storageStore?: StorageStore;
  onClosePopup?: () => void;
  now?: () => Date;
}

interface PopupNotice {
  message: string;
  isFrictionLock: boolean;
}

interface UnlockModalState {
  open: boolean;
  actionLabel?: string;
  retry?: () => Promise<void>;
  cancelMessage?: string;
}

interface ActiveTabInfo {
  tabId: number | null;
  url: string | null;
  platform: PlatformId | null;
}

const MODE_DEFAULT_PROFILES = new Set<string>([
  BUILT_IN_PROFILE_IDS.DEFAULT,
  BUILT_IN_PROFILE_IDS.USER_MODE,
  BUILT_IN_PROFILE_IDS.CREATOR_MODE,
]);

const DEFAULT_NOW = (): Date => new Date();

function isMatchingWhitelistEntry(
  entryPlatform: PlatformId,
  entryIdentifier: string,
  targetPlatform: PlatformId,
  targetIdentifier: string,
): boolean {
  if (entryPlatform !== targetPlatform) return false;
  return whitelistIdentifiersMatch(entryIdentifier, targetIdentifier);
}

const EMPTY_WEEKLY: WeeklyAnalyticsSummary = {
  startDateKey: '',
  endDateKey: '',
  totalHidden: 0,
  totalRedirectsBlocked: 0,
  estimatedSecondsReclaimed: 0,
  estimatedMinutesReclaimed: 0,
  label: 'This week: 0 hidden',
  byPlatform: {
    youtube: 0,
    facebook: 0,
    instagram: 0,
    x: 0,
    reddit: 0,
    linkedin: 0,
    tiktok: 0,
  },
  byContentType: {
    shorts: 0,
    reels: 0,
    stories: 0,
    ads: 0,
    recommendations: 0,
    keywords: 0,
    zapped: 0,
    redirect: 0,
  },
};

export function PopupApp({
  storageStore = defaultStorageStore,
  onClosePopup,
  now = DEFAULT_NOW,
}: PopupAppProps = {}) {
  const profileSelectId = useId();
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

  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<GlobalSettings | null>(null);
  const [profiles, setProfiles] = useState<Record<string, ContextProfile>>({});
  const [schedules, setSchedules] = useState<FocusSchedule[]>([]);
  const [effectiveState, setEffectiveState] = useState<EffectiveState | null>(
    null,
  );
  const [weeklySummary, setWeeklySummary] =
    useState<WeeklyAnalyticsSummary>(EMPTY_WEEKLY);
  const [webUsage, setWebUsage] = useState<
    Record<string, { seconds: number; visits: number; dateKey: string; domain: string }>
  >({});
  const [activeTab, setActiveTab] = useState<ActiveTabInfo>({
    tabId: null,
    url: null,
    platform: null,
  });
  const [selectedPlatform, setSelectedPlatform] =
    useState<PlatformId>('youtube');
  const [pageIdentity, setPageIdentity] = useState<PageIdentity | null>(null);
  const [trackerSnapshot, setTrackerSnapshot] =
    useState<TabTrackerSnapshot | null>(null);
  const [threatSnapshot, setThreatSnapshot] =
    useState<TabThreatSnapshot | null>(null);
  const [unreadThreatAlerts, setUnreadThreatAlerts] = useState(0);
  const [unreadEmailAlerts, setUnreadEmailAlerts] = useState(0);
  const [unreadPiiAlerts, setUnreadPiiAlerts] = useState(0);
  const [incognitoAllowed, setIncognitoAllowed] = useState(false);
  const [notice, setNotice] = useState<PopupNotice | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [unlockModal, setUnlockModal] = useState<UnlockModalState>({
    open: false,
  });

  const closePopup = useCallback(() => {
    if (onClosePopup) {
      onClosePopup();
      return;
    }
    try {
      window.close();
    } catch {
      // Ignore in test environments where window.close is a no-op.
    }
  }, [onClosePopup]);

  const openOptions = useCallback(async (hash?: string) => {
    const res = await sendRequest(
      'OPEN_OPTIONS_PAGE',
      hash ? { hash } : {},
    );
    if (res.ok) return;

    try {
      const base = browser.runtime.getURL('/options.html');
      const url = hash ? `${base}#${hash}` : base;
      await browser.tabs.create({ url });
    } catch {
      try {
        await browser.runtime.openOptionsPage();
      } catch {
        // Ignore if unavailable in test environment.
      }
    }
  }, []);

  const loadSnapshot = useCallback(async () => {
    const epoch = ++snapshotEpochRef.current;
    const currentNow = nowRef.current();
    const [
      nextSettings,
      nextProfiles,
      nextSchedules,
      nextAnalytics,
      nextWebUsage,
      nextThreatLog,
      nextEmailAlertLog,
      nextPiiLeakLog,
    ] = await Promise.all([
      storageStore.getSettings(),
      storageStore.getProfiles(),
      storageStore.getSchedules(),
      storageStore.getAnalytics(),
      storageStore.getWebUsage(),
      storageStore.getThreatLog(),
      storageStore.getEmailAlertLog(),
      storageStore.getPiiLeakLog(),
    ]);

    const [effectiveRes, incognitoRes] = await Promise.all([
      sendRequest('GET_EFFECTIVE_STATE', {}),
      sendRequest('GET_INCOGNITO_STATUS'),
    ]);
    const nextEffective = effectiveRes.ok
      ? effectiveRes.data
      : await storageStore.getEffectiveState({ now: currentNow });

    if (!mountedRef.current || epoch !== snapshotEpochRef.current) {
      return;
    }

    setSettings(nextSettings);
    setProfiles(nextProfiles);
    setSchedules(nextSchedules);
    setEffectiveState(nextEffective);
    setWeeklySummary(computeWeeklySummary(nextAnalytics, currentNow));
    setWebUsage(nextWebUsage);
    setIncognitoAllowed(incognitoRes.ok ? incognitoRes.data.allowed : false);
    setUnreadThreatAlerts(
      computeThreatReport(nextThreatLog, { now: currentNow }).unreadAlerts,
    );
    setUnreadEmailAlerts(
      computeEmailSecurityReport(nextEmailAlertLog, { now: currentNow })
        .unreadAlerts,
    );
    setUnreadPiiAlerts(
      computePiiLeakReport(nextPiiLeakLog, { now: currentNow }).unreadAlerts,
    );
  }, [storageStore]);

  const detectActiveTab = useCallback(async () => {
    let tab: Browser.tabs.Tab | undefined;
    try {
      const tabs = await browser.tabs.query({
        active: true,
        currentWindow: true,
      });
      tab = tabs[0];
    } catch {
      tab = undefined;
    }

    const url = tab?.url ?? null;
    const tabId = typeof tab?.id === 'number' ? tab.id : null;
    const platform = resolvePlatformFromUrl(url);

    setActiveTab({ tabId, url, platform });
    if (tabId !== null) {
      const [snapRes, threatRes] = await Promise.all([
        sendRequest('GET_TAB_TRACKER_SNAPSHOT', { tabId }),
        sendRequest('GET_TAB_THREAT_SNAPSHOT', { tabId }),
      ]);
      setTrackerSnapshot(snapRes.ok ? snapRes.data : null);
      setThreatSnapshot(threatRes.ok ? threatRes.data : null);
    } else {
      setTrackerSnapshot(null);
      setThreatSnapshot(null);
    }
    if (platform) {
      setSelectedPlatform(platform);
      const urlIdentity = url
        ? detectPrimaryIdentifierFromUrl(platform, url)
        : null;
      setPageIdentity(urlIdentity);

      // Query the active tab's content script for DOM-resolved identities (e.g. YouTube watch page owner)
      if (tabId !== null) {
        try {
          const response = (await browser.tabs.sendMessage(tabId, {
            kind: 'FL_PAGE_CONTEXT_REQUEST',
          })) as
            | { platform?: PlatformId; primary?: PageIdentity | null }
            | undefined;
          if (response?.primary?.identifier) {
            setPageIdentity(response.primary);
          }
        } catch {
          // Content script may not be mounted yet; URL identity fallback remains intact.
        }
      }
    } else {
      setPageIdentity(null);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        await Promise.all([loadSnapshot(), detectActiveTab()]);
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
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
      const hasRelevant = Object.keys(changes).some(
        (key) =>
          key === BG_SITE_UNLOCKS_KEY ||
          key === BG_POMODORO_STATE_KEY ||
          key.startsWith('fl:'),
      );
      if (!hasRelevant) return;
      void loadSnapshot();
    };
    browser.storage.onChanged.addListener(handleStorageChanged);

    return () => {
      cancelled = true;
      unsubState();
      browser.storage.onChanged.removeListener(handleStorageChanged);
    };
  }, [detectActiveTab, loadSnapshot]);

  const pomodoroState = effectiveState?.pomodoro;
  const pomodoroConfig = effectiveState?.pomodoroConfig;
  const [pomoSeconds, setPomoSeconds] = useState<number>(
    pomodoroState?.remainingSeconds ?? (pomodoroConfig?.workMinutes ?? 25) * 60,
  );

  useEffect(() => {
    const computeRem = () => {
      if (pomodoroState?.status === 'RUNNING' && pomodoroState.endsAt !== null) {
        return Math.max(
          0,
          Math.ceil((pomodoroState.endsAt - nowRef.current().getTime()) / 1000),
        );
      }
      return (
        pomodoroState?.remainingSeconds ??
        (pomodoroConfig?.workMinutes ?? 25) * 60
      );
    };
    setPomoSeconds(computeRem());
    if (pomodoroState?.status !== 'RUNNING') return;
    const id = window.setInterval(() => {
      setPomoSeconds(computeRem());
    }, 1000);
    return () => window.clearInterval(id);
  }, [
    pomodoroState?.status,
    pomodoroState?.endsAt,
    pomodoroState?.remainingSeconds,
    pomodoroConfig?.workMinutes,
  ]);

  const handlePomodoroControl = async (
    action: 'START' | 'PAUSE' | 'RESUME' | 'SKIP' | 'STOP',
  ) => {
    setBusyKey('pomodoro');
    setNotice(null);
    try {
      const res = await sendRequest('POMODORO_CONTROL', { action });
      if (!res.ok) {
        if (res.error === 'LOCKED_BY_FRICTION') {
          openFrictionGate({
            actionLabel: 'Modify active strict Pomodoro session',
            cancelMessage: res.message,
            retry: async () => {
              await handlePomodoroControl(action);
            },
          });
          return;
        }
        showError(res.message, res.error);
        return;
      }
      await loadSnapshot();
    } finally {
      setBusyKey(null);
    }
  };

  const formatPomoClock = (secs: number) => {
    const safe = Math.max(0, Math.floor(secs));
    const m = Math.floor(safe / 60);
    const s = safe % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const showError = (message: string, errorCode?: string) => {
    setNotice({
      message,
      isFrictionLock: errorCode === 'LOCKED_BY_FRICTION',
    });
  };

  const openFrictionGate = (opts: {
    actionLabel: string;
    cancelMessage: string;
    retry: () => Promise<void>;
  }) => {
    setUnlockModal({
      open: true,
      actionLabel: opts.actionLabel,
      cancelMessage: opts.cancelMessage,
      retry: opts.retry,
    });
  };

  const handleTogglePaused = async (nextPaused: boolean) => {
    setNotice(null);
    setBusyKey('paused');
    try {
      const res = await sendRequest('SET_PAUSED', { paused: nextPaused });
      if (!res.ok) {
        if (res.error === 'LOCKED_BY_FRICTION') {
          openFrictionGate({
            actionLabel: 'Pause FocusLayer',
            cancelMessage: res.message,
            retry: async () => {
              await handleTogglePaused(nextPaused);
            },
          });
          return;
        }
        showError(res.message, res.error);
        return;
      }
      await loadSnapshot();
    } finally {
      setBusyKey(null);
    }
  };

  const handleSwitchMode = async (mode: AppMode) => {
    if (!effectiveState || !settings) return;
    setNotice(null);
    setBusyKey('mode');
    try {
      const currentProfileId = effectiveState.activeProfileId;
      if (
        currentProfileId === null ||
        MODE_DEFAULT_PROFILES.has(currentProfileId)
      ) {
        const targetProfileId =
          mode === 'CREATOR'
            ? BUILT_IN_PROFILE_IDS.CREATOR_MODE
            : BUILT_IN_PROFILE_IDS.USER_MODE;
        const res = await sendRequest('ACTIVATE_PROFILE', {
          profileId: targetProfileId,
        });
        if (!res.ok) {
          if (res.error === 'LOCKED_BY_FRICTION') {
            openFrictionGate({
              actionLabel: `Switch to ${mode === 'CREATOR' ? 'Creator' : 'User'} Mode`,
              cancelMessage: res.message,
              retry: async () => {
                await handleSwitchMode(mode);
              },
            });
            return;
          }
          showError(res.message, res.error);
          return;
        }
      } else {
        const res = await sendRequest('SET_MODE', { mode });
        if (!res.ok) {
          if (res.error === 'LOCKED_BY_FRICTION') {
            openFrictionGate({
              actionLabel: `Switch to ${mode === 'CREATOR' ? 'Creator' : 'User'} Mode`,
              cancelMessage: res.message,
              retry: async () => {
                await handleSwitchMode(mode);
              },
            });
            return;
          }
          showError(res.message, res.error);
          return;
        }
      }
      await loadSnapshot();
    } finally {
      setBusyKey(null);
    }
  };

  const handleSelectProfile = async (profileId: string) => {
    if (!profileId) return;
    setNotice(null);
    setBusyKey('profile');
    try {
      const res = await sendRequest('ACTIVATE_PROFILE', { profileId });
      if (!res.ok) {
        if (res.error === 'LOCKED_BY_FRICTION') {
          openFrictionGate({
            actionLabel: `Switch to "${profiles[profileId]?.name ?? profileId}"`,
            cancelMessage: res.message,
            retry: async () => {
              await handleSelectProfile(profileId);
            },
          });
          return;
        }
        showError(res.message, res.error);
        return;
      }
      await loadSnapshot();
    } finally {
      setBusyKey(null);
    }
  };

  const handleTogglePreset = async (presetId: string) => {
    if (!effectiveState) return;
    setNotice(null);
    setBusyKey(`preset:${presetId}`);
    try {
      const nextProfileId =
        effectiveState.effectiveProfileId === presetId
          ? BUILT_IN_PROFILE_IDS.DEFAULT
          : presetId;
      const res = await sendRequest('ACTIVATE_PROFILE', {
        profileId: nextProfileId,
      });
      if (!res.ok) {
        if (res.error === 'LOCKED_BY_FRICTION') {
          openFrictionGate({
            actionLabel: `Apply preset "${profiles[nextProfileId]?.name ?? nextProfileId}"`,
            cancelMessage: res.message,
            retry: async () => {
              await handleTogglePreset(presetId);
            },
          });
          return;
        }
        showError(res.message, res.error);
        return;
      }
      await loadSnapshot();
    } finally {
      setBusyKey(null);
    }
  };

  const handleQuickToggle = async (
    toggle: PlatformQuickToggle,
    nextEnabled: boolean,
  ) => {
    if (!effectiveState) return;
    const profileId = effectiveState.effectiveProfileId;
    setNotice(null);
    setBusyKey(toggle.id);

    try {
      if (toggle.ruleKeys.length === 1) {
        const ruleKey = toggle.ruleKeys[0]!;
        const res = await sendRequest('UPDATE_RULE', {
          profileId,
          platform: selectedPlatform,
          ruleKey,
          enabled: nextEnabled,
        });
        if (!res.ok) {
          if (res.error === 'LOCKED_BY_FRICTION') {
            openFrictionGate({
              actionLabel: `Disable ${toggle.label}`,
              cancelMessage: res.message,
              retry: async () => {
                await handleQuickToggle(toggle, nextEnabled);
              },
            });
            return;
          }
          showError(res.message, res.error);
          return;
        }
      } else {
        const currentProfile = profiles[profileId];
        if (!currentProfile) {
          showError('Active profile could not be loaded.');
          return;
        }
        const nextPlatformRules = { ...currentProfile.rules[selectedPlatform] };
        for (const key of toggle.ruleKeys) {
          nextPlatformRules[key] = nextEnabled;
        }
        const updatedProfile: ContextProfile = {
          ...currentProfile,
          rules: {
            ...currentProfile.rules,
            [selectedPlatform]: nextPlatformRules,
          },
          updatedAt: now().toISOString(),
        };
        const res = await sendRequest('UPSERT_PROFILE', {
          profile: updatedProfile,
        });
        if (!res.ok) {
          if (res.error === 'LOCKED_BY_FRICTION') {
            openFrictionGate({
              actionLabel: `Disable ${toggle.label}`,
              cancelMessage: res.message,
              retry: async () => {
                await handleQuickToggle(toggle, nextEnabled);
              },
            });
            return;
          }
          showError(res.message, res.error);
          return;
        }
      }
      await loadSnapshot();
    } finally {
      setBusyKey(null);
    }
  };

  const isZappableTab =
    activeTab.tabId !== null &&
    typeof activeTab.url === 'string' &&
    /^https?:\/\//i.test(activeTab.url);

  const handleZapElement = async () => {
    if (!isZappableTab || activeTab.tabId === null) return;
    setNotice(null);
    setBusyKey('zap');
    try {
      const res = await sendRequest('START_ZAPPER_MODE', {
        tabId: activeTab.tabId,
      });
      if (!res.ok) {
        showError(res.message, res.error);
        return;
      }
      closePopup();
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleWhitelist = async () => {
    if (!activeTab.platform || !pageIdentity) return;
    setNotice(null);
    setBusyKey('whitelist');
    try {
      const res = await sendRequest('TOGGLE_WHITELIST', {
        platform: activeTab.platform,
        identifier: pageIdentity.identifier,
        label: pageIdentity.label,
        exemptRules: ['*'],
      });
      if (!res.ok) {
        if (res.error === 'LOCKED_BY_FRICTION') {
          openFrictionGate({
            actionLabel: `Whitelist ${pageIdentity.label}`,
            cancelMessage: res.message,
            retry: async () => {
              await handleToggleWhitelist();
            },
          });
          return;
        }
        showError(res.message, res.error);
        return;
      }
      await loadSnapshot();
    } finally {
      setBusyKey(null);
    }
  };

  const handleQuickBlockDomain = async (
    domain: string,
    blocked: boolean,
    pathPrefix?: string,
  ) => {
    setBusyKey('quick-block');
    setNotice(null);
    try {
      const res = await sendRequest('TOGGLE_QUICK_BLOCK_DOMAIN', {
        domain,
        blocked,
        ...(pathPrefix ? { pathPrefix } : {}),
      });
      if (!res.ok) {
        if (res.error === 'LOCKED_BY_FRICTION') {
          setUnlockModal({
            open: true,
            actionLabel: `Unblock ${pathPrefix ? `${domain}${pathPrefix}` : domain}`,
            cancelMessage: res.message,
            retry: async () => {
              await handleQuickBlockDomain(domain, blocked, pathPrefix);
            },
          });
          return;
        }
        setNotice({ message: res.message, isFrictionLock: false });
        return;
      }
      await loadSnapshot();
    } finally {
      setBusyKey(null);
    }
  };

  const handleAllowDomainException = async (
    domain: string,
    pathPrefix?: string,
  ) => {
    setBusyKey('quick-block');
    setNotice(null);
    try {
      const res = await sendRequest('TOGGLE_QUICK_DOMAIN_EXCEPTION', {
        domain,
        ...(pathPrefix ? { pathPrefix } : {}),
        exempted: true,
      });
      if (!res.ok) {
        if (res.error === 'LOCKED_BY_FRICTION') {
          setUnlockModal({
            open: true,
            actionLabel: `Allow ${pathPrefix ? `${domain}${pathPrefix}` : domain}`,
            cancelMessage: res.message,
            retry: async () => {
              await handleAllowDomainException(domain, pathPrefix);
            },
          });
          return;
        }
        setNotice({ message: res.message, isFrictionLock: false });
        return;
      }
      await loadSnapshot();
    } finally {
      setBusyKey(null);
    }
  };

  const handleRemoveDomainException = async (
    domain: string,
    pathPrefix?: string,
  ) => {
    setBusyKey('quick-block');
    setNotice(null);
    try {
      const res = await sendRequest('TOGGLE_QUICK_DOMAIN_EXCEPTION', {
        domain,
        ...(pathPrefix ? { pathPrefix } : {}),
        exempted: false,
      });
      if (!res.ok) {
        setNotice({ message: res.message, isFrictionLock: false });
        return;
      }
      await loadSnapshot();
    } finally {
      setBusyKey(null);
    }
  };

  const handleRevokeTempUnlock = async (domain: string, pathPrefix?: string) => {
    setBusyKey('quick-block');
    setNotice(null);
    try {
      const res = await sendRequest('REVOKE_SITE_UNLOCK', {
        domain,
        ...(pathPrefix ? { pathPrefix } : {}),
      });
      if (!res.ok) {
        setNotice({ message: res.message, isFrictionLock: false });
        return;
      }
      await loadSnapshot();
    } finally {
      setBusyKey(null);
    }
  };

  const isPaused = effectiveState?.isPaused === true;
  const currentWebHost =
    activeTab.platform === null ? extractRegistrableHost(activeTab.url) : null;
  const currentBlockStatus =
    activeTab.platform === null && activeTab.url && currentWebHost
      ? evaluateCustomBlockForUrl(
          activeTab.url,
          effectiveState?.blocklist ?? [],
          effectiveState?.domainExceptions ?? [],
          false,
          effectiveState?.tempSiteUnlocks,
          now().getTime(),
          effectiveState?.whitelistOnlyMode,
          {
            scheduleName: effectiveState?.activeScheduleName ?? undefined,
            blockedDomains: effectiveState?.activeScheduleBlockedDomains,
            enableWhitelistOnly: effectiveState?.activeScheduleWhitelistOnly,
          },
          effectiveState?.adultContent,
        )
      : null;
  const activeTempUnlock =
    currentBlockStatus !== null && !currentBlockStatus.blocked
      ? currentBlockStatus.tempUnlock
      : undefined;
  const activePlatformTempUnlock =
    activeTab.platform !== null && activeTab.url
      ? isHostTemporarilyUnlocked(
          activeTab.url,
          effectiveState?.tempSiteUnlocks,
          now().getTime(),
        )
      : undefined;
  const isCurrentWebLocalhost =
    activeTab.platform === null &&
    activeTab.url !== null &&
    isLocalhostUrl(activeTab.url);
  const isCurrentWebBlocked = currentBlockStatus?.blocked === true;
  const isCurrentWebExempt =
    currentBlockStatus !== null &&
    !currentBlockStatus.blocked &&
    currentBlockStatus.exemptedBy !== undefined;
  const activeMode = effectiveState?.activeMode ?? 'USER';
  const activePlatformMeta = PLATFORM_META[selectedPlatform];
  const platformRules = effectiveState?.rules[selectedPlatform] ?? {};
  const quickToggles = PLATFORM_QUICK_TOGGLES[selectedPlatform];
  const { active: activeCount, total: totalCount } =
    countActivePlatformSwitches(selectedPlatform, platformRules);

  const customProfiles = Object.values(profiles)
    .filter((p) => !p.isBuiltIn)
    .sort((a, b) => a.name.localeCompare(b.name));
  const builtInProfiles = Object.values(profiles).filter((p) => p.isBuiltIn);

  const isJustVideoActive =
    effectiveState?.effectiveProfileId === BUILT_IN_PROFILE_IDS.JUST_THE_VIDEO;
  const isNoNumbersActive =
    effectiveState?.effectiveProfileId === BUILT_IN_PROFILE_IDS.NO_NUMBERS;

  const isCurrentWhitelisted =
    activeTab.platform !== null &&
    pageIdentity !== null &&
    (effectiveState?.whitelist ?? []).some((entry) =>
      isMatchingWhitelistEntry(
        entry.platform,
        entry.identifier,
        activeTab.platform!,
        pageIdentity.identifier,
      ),
    );

  const activeSchedule = effectiveState
    ? findActiveSchedule(schedules, effectiveState.activeScheduleName)
    : null;
  const enabledScheduleCount = schedules.filter((s) => s.enabled).length;

  const currentLimit = effectiveState?.limits[selectedPlatform];
  const limitUsedMinutes = currentLimit
    ? Math.floor(currentLimit.usedSecondsToday / 60)
    : 0;
  const limitTotalMinutes = currentLimit?.dailyLimitMinutes ?? 30;
  const limitPct = currentLimit?.enabled
    ? Math.min(
        100,
        Math.round(
          (currentLimit.usedSecondsToday / Math.max(1, limitTotalMinutes * 60)) *
            100,
        ),
      )
    : 0;

  const frictionSummary =
    settings && effectiveState
      ? formatFrictionStatus(settings, effectiveState, now().getTime())
      : { active: false, locked: false, text: 'Off' };

  return (
    <main
      className="flex w-[360px] flex-col gap-3 p-4 select-none"
      style={{
        backgroundColor: 'var(--fl-bg)',
        color: 'var(--fl-text)',
        minBlockSize: '472px',
      }}
    >
      {/* 1. Header */}
      <header className="flex h-7 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Layers
            className="h-4 w-4 shrink-0"
            style={{ color: 'var(--fl-text)' }}
            aria-hidden="true"
          />
          <h1 className="text-[14px] font-semibold tracking-tight">
            FocusLayer
          </h1>
          <span
            className="inline-flex items-center gap-1.5 rounded border px-1.5 py-0.5 text-[11px] font-medium leading-none"
            style={{
              backgroundColor: 'var(--fl-surface)',
              borderColor: 'var(--fl-border)',
              color: 'var(--fl-text-muted)',
            }}
          >
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{
                backgroundColor: isPaused
                  ? 'var(--fl-text-muted)'
                  : 'var(--fl-accent)',
              }}
              aria-hidden="true"
            />
            <span>{isPaused ? 'Paused' : 'Active'}</span>
          </span>
        </div>

        <div className="flex items-center gap-2">
          <Switch
            size="md"
            checked={!isPaused}
            disabled={loading || busyKey === 'paused'}
            aria-label="Master FocusLayer protection"
            onChange={(nextActive) => void handleTogglePaused(!nextActive)}
          />
          <button
            type="button"
            aria-label="Open FocusLayer Settings"
            onClick={() => void openOptions()}
            className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md border transition-colors"
            style={{
              backgroundColor: 'var(--fl-surface)',
              borderColor: 'var(--fl-border)',
              color: 'var(--fl-text-muted)',
            }}
          >
            <Settings className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Inline Feedback / Friction Lock Notice */}
      {notice ? (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 rounded-md border px-2.5 py-2 text-[11.5px] leading-snug"
          style={{
            backgroundColor: notice.isFrictionLock
              ? 'var(--fl-warning-subtle)'
              : 'var(--fl-surface-elevated)',
            borderColor: notice.isFrictionLock
              ? 'var(--fl-warning-border)'
              : 'var(--fl-border)',
            color: notice.isFrictionLock
              ? 'var(--fl-warning)'
              : 'var(--fl-text)',
          }}
        >
          <div className="flex min-w-0 items-start gap-1.5">
            <AlertTriangle
              className="mt-0.5 h-3.5 w-3.5 shrink-0"
              aria-hidden="true"
            />
            <span className="min-w-0">{notice.message}</span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {notice.isFrictionLock ? (
              <button
                type="button"
                onClick={() =>
                  setUnlockModal({
                    open: true,
                    actionLabel: 'Unlock settings for 10 minutes',
                  })
                }
                className="cursor-pointer font-semibold underline underline-offset-2"
              >
                Unlock
              </button>
            ) : null}
            <button
              type="button"
              aria-label="Dismiss notice"
              onClick={() => setNotice(null)}
              className="cursor-pointer opacity-75 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}

      {isPaused ? (
        <div
          className="rounded-md border px-2.5 py-1.5 text-[11.5px]"
          style={{
            backgroundColor: 'var(--fl-surface)',
            borderColor: 'var(--fl-border)',
            color: 'var(--fl-text-muted)',
          }}
        >
          Paused — toggle the master switch to resume protection.
        </div>
      ) : null}

      {/* Controls Container */}
      <div
        className={`flex flex-1 flex-col gap-3 transition-opacity duration-150 ${
          isPaused ? 'opacity-50' : ''
        }`}
      >
        {/* 2. Mode & Profile Switcher */}
        <section aria-label="Mode and Profile" className="flex flex-col gap-2">
          <div
            role="group"
            aria-label="Operating Mode"
            className="grid grid-cols-2 rounded-md border p-0.5"
            style={{
              backgroundColor: 'var(--fl-surface)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <button
              type="button"
              aria-pressed={activeMode === 'USER'}
              disabled={loading || busyKey === 'mode'}
              onClick={() => void handleSwitchMode('USER')}
              className="h-7 cursor-pointer rounded text-[12px] font-medium transition-colors disabled:cursor-not-allowed"
              style={
                activeMode === 'USER'
                  ? {
                      backgroundColor: 'var(--fl-segment-active-bg)',
                      color: 'var(--fl-segment-active-text)',
                    }
                  : {
                      backgroundColor: 'transparent',
                      color: 'var(--fl-text-muted)',
                    }
              }
            >
              User Mode
            </button>
            <button
              type="button"
              aria-pressed={activeMode === 'CREATOR'}
              disabled={loading || busyKey === 'mode'}
              onClick={() => void handleSwitchMode('CREATOR')}
              className="h-7 cursor-pointer rounded text-[12px] font-medium transition-colors disabled:cursor-not-allowed"
              style={
                activeMode === 'CREATOR'
                  ? {
                      backgroundColor: 'var(--fl-segment-active-bg)',
                      color: 'var(--fl-segment-active-text)',
                    }
                  : {
                      backgroundColor: 'transparent',
                      color: 'var(--fl-text-muted)',
                    }
              }
            >
              Creator Mode
            </button>
          </div>

          <div className="flex items-center gap-2">
            <label
              htmlFor={profileSelectId}
              className="shrink-0 text-[12px]"
              style={{ color: 'var(--fl-text-muted)' }}
            >
              Profile
            </label>
            <select
              id={profileSelectId}
              value={effectiveState?.effectiveProfileId ?? BUILT_IN_PROFILE_IDS.DEFAULT}
              disabled={loading || busyKey === 'profile'}
              onChange={(e) => void handleSelectProfile(e.target.value)}
              className="h-8 min-w-0 flex-1 cursor-pointer rounded-md border px-2 text-[12px] font-medium"
              style={{
                backgroundColor: 'var(--fl-surface)',
                borderColor: 'var(--fl-border)',
                color: 'var(--fl-text)',
              }}
            >
              {customProfiles.length > 0 ? (
                <optgroup label="Custom Profiles">
                  {customProfiles.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {profile.name}
                    </option>
                  ))}
                </optgroup>
              ) : null}
              <optgroup label="Built-In & Presets">
                {builtInProfiles.map((profile) => (
                  <option key={profile.id} value={profile.id}>
                    {profile.name}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>
        </section>

        {/* Inline Threat Alert Banner */}
        {effectiveState?.threatProtection?.showAlerts !== false &&
        unreadThreatAlerts > 0 ? (
          <div
            data-fl-threat-alert-banner="true"
            role="status"
            className="flex items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-[11.5px]"
            style={{
              backgroundColor: 'var(--fl-danger-subtle)',
              borderColor: 'var(--fl-danger-border)',
              color: 'var(--fl-danger)',
            }}
          >
            <div className="flex min-w-0 items-center gap-1.5">
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate font-medium">
                {unreadThreatAlerts} threat{unreadThreatAlerts === 1 ? '' : 's'}{' '}
                blocked
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => void openOptions('threats')}
                className="cursor-pointer font-semibold underline underline-offset-2"
              >
                View
              </button>
              <button
                type="button"
                onClick={() => {
                  void (async () => {
                    const res = await sendRequest('DISMISS_THREAT_ALERTS');
                    if (res.ok) setUnreadThreatAlerts(0);
                  })();
                }}
                className="cursor-pointer underline-offset-2 hover:underline"
              >
                Dismiss
              </button>
            </div>
          </div>
        ) : null}

        {/* Optional Quick-Block bar for arbitrary websites */}
        {activeTab.platform === null && currentWebHost ? (
          <section
            aria-label="Current Website Blocklist"
            className="flex items-center justify-between gap-2 rounded-md border px-3 py-2"
            style={{
              backgroundColor: 'var(--fl-surface)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate font-mono text-[12px] font-medium">
                  {currentWebHost}
                </span>
                <span
                  className="shrink-0 rounded border px-1.5 py-0.5 text-[9.5px] font-medium"
                  style={
                    isCurrentWebBlocked
                      ? {
                          backgroundColor: 'var(--fl-danger-subtle)',
                          borderColor: 'var(--fl-danger-border)',
                          color: 'var(--fl-danger)',
                        }
                      : activeTempUnlock
                        ? {
                            backgroundColor: 'var(--fl-warning-subtle)',
                            borderColor: 'var(--fl-warning-border)',
                            color: 'var(--fl-warning)',
                          }
                        : isCurrentWebExempt
                          ? {
                              backgroundColor: 'var(--fl-accent-subtle)',
                              borderColor: 'var(--fl-accent-border)',
                              color: 'var(--fl-accent)',
                            }
                          : {
                              backgroundColor: 'var(--fl-surface-elevated)',
                              borderColor: 'var(--fl-border)',
                              color: 'var(--fl-text-muted)',
                            }
                  }
                >
                  {isCurrentWebBlocked
                    ? currentBlockStatus?.blocked &&
                      currentBlockStatus.reason === 'adult_content'
                      ? 'Adult Filter'
                      : currentBlockStatus?.blocked &&
                          currentBlockStatus.reason === 'whitelist_only'
                        ? 'Whitelist-Only'
                        : currentBlockStatus?.blocked &&
                            currentBlockStatus.reason === 'scheduled_block'
                          ? 'Scheduled Block'
                          : 'Blocked'
                    : activeTempUnlock
                      ? `Unlocked · ${Math.max(1, Math.ceil((activeTempUnlock.expiresAt - now().getTime()) / 60_000))}m left`
                      : isCurrentWebExempt
                        ? 'Exempt'
                        : isCurrentWebLocalhost
                          ? 'Localhost'
                          : 'Active'}
                </span>
              </div>
              <div className="mt-0.5 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void openOptions('blocklist')}
                  className="cursor-pointer text-[10.5px] underline-offset-2 hover:underline"
                  style={{ color: 'var(--fl-text-muted)' }}
                >
                  Manage blocklist &amp; redirects
                </button>
                {(() => {
                  const todayEntry =
                    webUsage[`${getLocalDateKey(now())}:${currentWebHost}`];
                  if (!todayEntry || todayEntry.seconds <= 0) return null;
                  const totalMins = Math.floor(todayEntry.seconds / 60);
                  const hours = Math.floor(totalMins / 60);
                  const remMins = totalMins % 60;
                  const label =
                    todayEntry.seconds < 60
                      ? '< 1m'
                      : hours === 0
                        ? `${totalMins}m`
                        : remMins === 0
                          ? `${hours}h`
                          : `${hours}h ${remMins}m`;
                  return (
                    <button
                      type="button"
                      onClick={() => void openOptions('reports')}
                      className="tabular-nums cursor-pointer text-[10.5px] underline-offset-2 hover:underline"
                      style={{ color: 'var(--fl-accent)' }}
                    >
                      · Today: {label}
                    </button>
                  );
                })()}
              </div>
            </div>
            {activeTempUnlock ? (
              <button
                type="button"
                disabled={loading || busyKey === 'quick-block'}
                onClick={() =>
                  void handleRevokeTempUnlock(
                    activeTempUnlock.domain,
                    activeTempUnlock.pathPrefix,
                  )
                }
                className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2.5 text-[11px] font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--fl-warning-subtle)',
                  borderColor: 'var(--fl-warning-border)',
                  color: 'var(--fl-warning)',
                }}
              >
                <Lock className="h-3 w-3" aria-hidden="true" />
                Re-lock
              </button>
            ) : isCurrentWebBlocked &&
              currentBlockStatus?.blocked &&
              currentBlockStatus.reason === 'adult_content' ? (
              <button
                type="button"
                onClick={() => void openOptions('blocklist')}
                className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2.5 text-[11px] font-semibold"
                style={{
                  backgroundColor: 'var(--fl-surface-elevated)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text-secondary)',
                }}
              >
                <Settings className="h-3 w-3" aria-hidden="true" />
                Manage
              </button>
            ) : isCurrentWebBlocked &&
              currentBlockStatus?.blocked &&
              currentBlockStatus.reason === 'scheduled_block' ? (
              <button
                type="button"
                onClick={() => void openOptions('schedules')}
                className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2.5 text-[11px] font-semibold"
                style={{
                  backgroundColor: 'var(--fl-surface-elevated)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text-secondary)',
                }}
              >
                <Clock className="h-3 w-3" aria-hidden="true" />
                Schedules
              </button>
            ) : isCurrentWebBlocked &&
              currentBlockStatus?.blocked &&
              currentBlockStatus.reason === 'whitelist_only' ? (
              <button
                type="button"
                disabled={loading || busyKey === 'quick-block'}
                onClick={() =>
                  void handleAllowDomainException(currentBlockStatus.domain)
                }
                className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2.5 text-[11px] font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--fl-accent-subtle)',
                  borderColor: 'var(--fl-accent-border)',
                  color: 'var(--fl-accent)',
                }}
              >
                <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                Allow Site
              </button>
            ) : isCurrentWebBlocked &&
              currentBlockStatus?.blocked &&
              currentBlockStatus.reason === 'blocklist' ? (
              <button
                type="button"
                disabled={loading || busyKey === 'quick-block'}
                onClick={() =>
                  void handleQuickBlockDomain(
                    currentBlockStatus.entry.domain,
                    false,
                    currentBlockStatus.entry.pathPrefix,
                  )
                }
                className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2.5 text-[11px] font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--fl-surface-elevated)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text-secondary)',
                }}
              >
                <ShieldBan className="h-3 w-3" aria-hidden="true" />
                Unblock
              </button>
            ) : isCurrentWebExempt && currentBlockStatus?.exemptedBy ? (
              <button
                type="button"
                disabled={loading || busyKey === 'quick-block'}
                onClick={() =>
                  void handleRemoveDomainException(
                    currentBlockStatus.exemptedBy!.domain,
                    currentBlockStatus.exemptedBy!.pathPrefix,
                  )
                }
                className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2.5 text-[11px] font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--fl-surface-elevated)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text-secondary)',
                }}
              >
                <X className="h-3 w-3" aria-hidden="true" />
                Remove Exception
              </button>
            ) : isCurrentWebLocalhost ? null : (
              <button
                type="button"
                disabled={loading || busyKey === 'quick-block'}
                onClick={() => void handleQuickBlockDomain(currentWebHost, true)}
                className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2.5 text-[11px] font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--fl-danger-subtle)',
                  borderColor: 'var(--fl-danger-border)',
                  color: 'var(--fl-danger)',
                }}
              >
                <ShieldBan className="h-3 w-3" aria-hidden="true" />
                Block Site
              </button>
            )}
          </section>
        ) : activeTab.platform !== null && activePlatformTempUnlock ? (
          <section
            aria-label="Temporary Site Unlock"
            className="flex items-center justify-between gap-2 rounded-md border px-3 py-2"
            style={{
              backgroundColor: 'var(--fl-surface)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate font-mono text-[12px] font-medium">
                  {activePlatformTempUnlock.pathPrefix
                    ? `${activePlatformTempUnlock.domain}${activePlatformTempUnlock.pathPrefix}`
                    : activePlatformTempUnlock.domain}
                </span>
                <span
                  className="shrink-0 rounded border px-1.5 py-0.5 text-[9.5px] font-medium"
                  style={{
                    backgroundColor: 'var(--fl-warning-subtle)',
                    borderColor: 'var(--fl-warning-border)',
                    color: 'var(--fl-warning)',
                  }}
                >
                  {`Unlocked · ${Math.max(1, Math.ceil((activePlatformTempUnlock.expiresAt - now().getTime()) / 60_000))}m left`}
                </span>
              </div>
            </div>
            <button
              type="button"
              disabled={loading || busyKey === 'quick-block'}
              onClick={() =>
                void handleRevokeTempUnlock(
                  activePlatformTempUnlock.domain,
                  activePlatformTempUnlock.pathPrefix,
                )
              }
              className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2.5 text-[11px] font-semibold disabled:cursor-not-allowed disabled:opacity-50"
              style={{
                backgroundColor: 'var(--fl-warning-subtle)',
                borderColor: 'var(--fl-warning-border)',
                color: 'var(--fl-warning)',
              }}
            >
              <Lock className="h-3 w-3" aria-hidden="true" />
              Re-lock
            </button>
          </section>
        ) : null}

        {/* 3. Current-Site Quick Toggles (or 7-Platform Switcher on Unsupported Sites) */}
        <section
          aria-label="Platform Controls"
          className="overflow-hidden rounded-md border"
          style={{
            backgroundColor: 'var(--fl-surface-elevated)',
            borderColor: 'var(--fl-border)',
          }}
        >
          {activeTab.platform === null ? (
            <div
              className="border-b px-2.5 py-2"
              style={{
                backgroundColor: 'var(--fl-surface)',
                borderColor: 'var(--fl-border)',
              }}
            >
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span
                  className="text-[11px] font-medium"
                  style={{ color: 'var(--fl-text-muted)' }}
                >
                  Unsupported tab · Editing {activePlatformMeta.name}
                </span>
                <span
                  className="tabular-nums rounded border px-1.5 py-0.5 text-[10.5px]"
                  style={{
                    backgroundColor: 'var(--fl-surface-elevated)',
                    borderColor: 'var(--fl-border)',
                    color: 'var(--fl-text-muted)',
                  }}
                >
                  {activeCount}/{totalCount} active
                </span>
              </div>
              <div
                role="group"
                aria-label="Quick switch platform"
                className="flex flex-wrap gap-1"
              >
                {PLATFORM_IDS.map((pid) => {
                  const meta = PLATFORM_META[pid];
                  const selected = pid === selectedPlatform;
                  return (
                    <button
                      key={pid}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setSelectedPlatform(pid)}
                      className="cursor-pointer rounded border px-1.5 py-1 text-[11px] font-medium transition-colors"
                      style={{
                        minBlockSize: '24px',
                        backgroundColor: selected
                          ? 'var(--fl-segment-active-bg)'
                          : 'var(--fl-surface-elevated)',
                        borderColor: selected
                          ? 'var(--fl-segment-active-bg)'
                          : 'var(--fl-border)',
                        color: selected
                          ? 'var(--fl-segment-active-text)'
                          : 'var(--fl-text-muted)',
                      }}
                    >
                      {meta.shortLabel}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div
              className="flex items-center justify-between border-b px-3 py-2"
              style={{
                backgroundColor: 'var(--fl-surface)',
                borderColor: 'var(--fl-border)',
              }}
            >
              <span className="truncate font-mono text-[12px] font-medium">
                {activePlatformMeta.domain}
              </span>
              <span
                data-fl-site-active-count="true"
                className="tabular-nums shrink-0 rounded border px-1.5 py-0.5 text-[11px]"
                style={{
                  backgroundColor: 'var(--fl-surface-elevated)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text-muted)',
                }}
              >
                {activeCount}/{totalCount} active
              </span>
            </div>
          )}

          <div
            className="fl-scroll max-h-[212px] overflow-y-auto"
            style={{ borderColor: 'var(--fl-border)' }}
          >
            {quickToggles.map((toggle, idx) => {
              const toggleState = getQuickToggleState(
                platformRules,
                toggle.ruleKeys,
              );
              const isActive = toggleState.state !== 'off';
              const isPartial =
                toggle.ruleKeys.length > 1 && toggleState.state === 'partial';
              const labelId = `fl-qt-${toggle.id}`;
              return (
                <div
                  key={toggle.id}
                  className={`flex min-h-[36px] items-center justify-between gap-2 px-3 py-1.5 ${
                    idx > 0 ? 'border-t' : ''
                  }`}
                  style={{ borderColor: 'var(--fl-border)' }}
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span
                      id={labelId}
                      className="truncate text-[12.5px] font-medium"
                      style={{
                        color: isActive
                          ? 'var(--fl-text-secondary)'
                          : 'var(--fl-text-muted)',
                      }}
                    >
                      {toggle.label}
                    </span>
                    {isPartial ? (
                      <button
                        type="button"
                        onClick={() => void openOptions('controls')}
                        title="Some sub-rules are disabled in Options. Click to customize."
                        className="tabular-nums shrink-0 cursor-pointer rounded border px-1.5 py-0.5 font-mono text-[9.5px] font-medium leading-none"
                        style={{
                          backgroundColor: 'var(--fl-warning-subtle)',
                          borderColor: 'var(--fl-warning-border)',
                          color: 'var(--fl-warning)',
                        }}
                      >
                        {toggleState.enabledCount}/{toggleState.totalCount} · Custom
                      </button>
                    ) : null}
                  </div>
                  <Switch
                    checked={isActive}
                    disabled={loading || busyKey === toggle.id}
                    aria-labelledby={labelId}
                    onChange={(next) => void handleQuickToggle(toggle, next)}
                  />
                </div>
              );
            })}
          </div>
        </section>

        {/* 4. Quick Actions Row (2x2 Grid) */}
        <section aria-label="Quick Actions" className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            aria-pressed={isJustVideoActive}
            disabled={loading || busyKey === `preset:${BUILT_IN_PROFILE_IDS.JUST_THE_VIDEO}`}
            onClick={() =>
              void handleTogglePreset(BUILT_IN_PROFILE_IDS.JUST_THE_VIDEO)
            }
            className="flex h-8 cursor-pointer items-center justify-between rounded-md border px-2.5 text-[12px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50"
            style={{
              backgroundColor: isJustVideoActive
                ? 'var(--fl-accent-subtle)'
                : 'var(--fl-surface)',
              borderColor: isJustVideoActive
                ? 'var(--fl-accent-border)'
                : 'var(--fl-border)',
              color: isJustVideoActive
                ? 'var(--fl-text)'
                : 'var(--fl-text-secondary)',
            }}
          >
            <span className="truncate">Just the video</span>
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full"
              style={{
                backgroundColor: isJustVideoActive
                  ? 'var(--fl-accent)'
                  : 'var(--fl-border-hover)',
              }}
              aria-hidden="true"
            />
          </button>

          <button
            type="button"
            aria-pressed={isNoNumbersActive}
            disabled={loading || busyKey === `preset:${BUILT_IN_PROFILE_IDS.NO_NUMBERS}`}
            onClick={() =>
              void handleTogglePreset(BUILT_IN_PROFILE_IDS.NO_NUMBERS)
            }
            className="flex h-8 cursor-pointer items-center justify-between rounded-md border px-2.5 text-[12px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50"
            style={{
              backgroundColor: isNoNumbersActive
                ? 'var(--fl-accent-subtle)'
                : 'var(--fl-surface)',
              borderColor: isNoNumbersActive
                ? 'var(--fl-accent-border)'
                : 'var(--fl-border)',
              color: isNoNumbersActive
                ? 'var(--fl-text)'
                : 'var(--fl-text-secondary)',
            }}
          >
            <span className="truncate">No numbers</span>
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full"
              style={{
                backgroundColor: isNoNumbersActive
                  ? 'var(--fl-accent)'
                  : 'var(--fl-border-hover)',
              }}
              aria-hidden="true"
            />
          </button>

          <button
            type="button"
            disabled={loading || !isZappableTab || busyKey === 'zap'}
            onClick={() => void handleZapElement()}
            className="flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-[12px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50"
            style={{
              backgroundColor: 'var(--fl-surface)',
              borderColor: 'var(--fl-border)',
              color: 'var(--fl-text-secondary)',
            }}
          >
            <Crosshair
              className="h-3.5 w-3.5 shrink-0"
              style={{ color: 'var(--fl-text-muted)' }}
              aria-hidden="true"
            />
            <span className="truncate">Zap Element</span>
          </button>

          <button
            type="button"
            aria-pressed={isCurrentWhitelisted}
            disabled={
              loading ||
              activeTab.platform === null ||
              pageIdentity === null ||
              busyKey === 'whitelist'
            }
            onClick={() => void handleToggleWhitelist()}
            className="flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-[12px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50"
            style={{
              backgroundColor: isCurrentWhitelisted
                ? 'var(--fl-accent-subtle)'
                : 'var(--fl-surface)',
              borderColor: isCurrentWhitelisted
                ? 'var(--fl-accent-border)'
                : 'var(--fl-border)',
              color: isCurrentWhitelisted
                ? 'var(--fl-text)'
                : 'var(--fl-text-secondary)',
            }}
          >
            <ShieldCheck
              className="h-3.5 w-3.5 shrink-0"
              style={{
                color: isCurrentWhitelisted
                  ? 'var(--fl-accent)'
                  : 'var(--fl-text-muted)',
              }}
              aria-hidden="true"
            />
            <span className="truncate">
              {isCurrentWhitelisted
                ? 'Whitelisted'
                : pageIdentity
                  ? `Whitelist ${pageIdentity.label}`
                  : 'Whitelist Channel'}
            </span>
          </button>
        </section>

        {/* 4b. Compact Pomodoro Timer Card */}
        <section
          aria-label="Pomodoro Timer"
          data-fl-popup-pomodoro="true"
          className="flex items-center justify-between gap-2 rounded-md border px-2.5 py-2"
          style={{
            backgroundColor:
              pomodoroState?.status === 'RUNNING' &&
              pomodoroState.phase === 'WORK'
                ? 'var(--fl-accent-subtle)'
                : 'var(--fl-surface)',
            borderColor:
              pomodoroState?.status === 'RUNNING' &&
              pomodoroState.phase === 'WORK'
                ? 'var(--fl-accent-border)'
                : 'var(--fl-border)',
          }}
        >
          <div className="flex min-w-0 items-center gap-2">
            <Timer
              className="h-3.5 w-3.5 shrink-0"
              style={{
                color:
                  pomodoroState?.status === 'RUNNING'
                    ? 'var(--fl-accent)'
                    : 'var(--fl-text-muted)',
              }}
              aria-hidden="true"
            />
            {pomodoroState && pomodoroState.status !== 'IDLE' ? (
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="tabular-nums font-mono text-[12px] font-semibold">
                  {formatPomoClock(pomoSeconds)}
                </span>
                <span
                  className="truncate text-[10.5px]"
                  style={{ color: 'var(--fl-text-muted)' }}
                >
                  {pomodoroState.phase === 'WORK'
                    ? 'Focus'
                    : pomodoroState.phase === 'LONG_BREAK'
                      ? 'Long break'
                      : 'Break'}{' '}
                  ·{' '}
                  {(() => {
                    const total = Math.max(
                      1,
                      pomodoroConfig?.cyclesBeforeLongBreak ?? 4,
                    );
                    const cycleNum =
                      pomodoroState.phase === 'WORK'
                        ? (pomodoroState.completedCycles % total) + 1
                        : pomodoroState.completedCycles === 0
                          ? 1
                          : ((pomodoroState.completedCycles - 1) % total) + 1;
                    return `${cycleNum}/${total}`;
                  })()}
                </span>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void openOptions('pomodoro')}
                className="cursor-pointer truncate text-left text-[11.5px] underline-offset-2 hover:underline"
                style={{ color: 'var(--fl-text-muted)' }}
              >
                Pomodoro · {pomodoroConfig?.workMinutes ?? 25}m /{' '}
                {pomodoroConfig?.shortBreakMinutes ?? 5}m
              </button>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {!pomodoroState || pomodoroState.status === 'IDLE' ? (
              <button
                type="button"
                disabled={loading || busyKey === 'pomodoro'}
                onClick={() => void handlePomodoroControl('START')}
                className="inline-flex h-6 cursor-pointer items-center gap-1 rounded px-2 text-[11px] font-semibold disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--fl-accent)',
                  color: '#ffffff',
                }}
              >
                <Play className="h-2.5 w-2.5" aria-hidden="true" />
                Start Focus
              </button>
            ) : (
              <>
                <button
                  type="button"
                  aria-label={
                    pomodoroState.status === 'RUNNING'
                      ? 'Pause Pomodoro'
                      : 'Resume Pomodoro'
                  }
                  disabled={busyKey === 'pomodoro'}
                  onClick={() =>
                    void handlePomodoroControl(
                      pomodoroState.status === 'RUNNING' ? 'PAUSE' : 'RESUME',
                    )
                  }
                  className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded border"
                  style={{
                    backgroundColor: 'var(--fl-surface-elevated)',
                    borderColor: 'var(--fl-border)',
                    color: 'var(--fl-text)',
                  }}
                >
                  {pomodoroState.status === 'RUNNING' ? (
                    <Pause className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    <Play className="h-3 w-3" aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  aria-label="Skip Pomodoro phase"
                  disabled={busyKey === 'pomodoro'}
                  onClick={() => void handlePomodoroControl('SKIP')}
                  className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded border"
                  style={{
                    backgroundColor: 'var(--fl-surface-elevated)',
                    borderColor: 'var(--fl-border)',
                    color: 'var(--fl-text-muted)',
                  }}
                >
                  <SkipForward className="h-3 w-3" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label="Reset Pomodoro"
                  disabled={busyKey === 'pomodoro'}
                  onClick={() => void handlePomodoroControl('STOP')}
                  className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded border"
                  style={{
                    backgroundColor: 'var(--fl-surface-elevated)',
                    borderColor: 'var(--fl-border)',
                    color: 'var(--fl-danger)',
                  }}
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                </button>
              </>
            )}
          </div>
        </section>

        {/* 5. Active Guardrails Status Strip */}
        <section
          aria-label="Active Guardrails"
          className="overflow-hidden rounded-md border"
          style={{
            backgroundColor: 'var(--fl-surface)',
            borderColor: 'var(--fl-border)',
          }}
        >
          {/* Focus Schedule */}
          <div className="flex items-center justify-between gap-2 px-2.5 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <Clock
                className="h-3.5 w-3.5 shrink-0"
                style={{
                  color: activeSchedule
                    ? 'var(--fl-accent)'
                    : 'var(--fl-text-muted)',
                }}
                aria-hidden="true"
              />
              <span
                className="truncate text-[11.5px]"
                style={{ color: 'var(--fl-text-muted)' }}
              >
                Focus Schedule:{' '}
                <span style={{ color: 'var(--fl-text)' }}>
                  {activeSchedule
                    ? `${activeSchedule.name} until ${activeSchedule.endTime}`
                    : enabledScheduleCount > 0
                      ? `${enabledScheduleCount} scheduled`
                      : 'Off'}
                </span>
              </span>
            </div>
            <button
              type="button"
              aria-label="Manage Focus Schedule"
              onClick={() => void openOptions('schedules')}
              className="shrink-0 cursor-pointer text-[11px] font-medium underline-offset-2 hover:underline"
              style={{ color: 'var(--fl-text-muted)' }}
            >
              Manage
            </button>
          </div>

          {/* Daily Site Limit */}
          <div
            className="flex flex-col gap-1.5 border-t px-2.5 py-2"
            style={{ borderColor: 'var(--fl-border)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <Hourglass
                  className="h-3.5 w-3.5 shrink-0"
                  style={{
                    color:
                      currentLimit?.enabled && limitPct >= 80
                        ? 'var(--fl-warning)'
                        : currentLimit?.enabled
                          ? 'var(--fl-accent)'
                          : 'var(--fl-text-muted)',
                  }}
                  aria-hidden="true"
                />
                <span
                  className="truncate text-[11.5px]"
                  style={{ color: 'var(--fl-text-muted)' }}
                >
                  {activePlatformMeta.name} Limit:{' '}
                  <span
                    className="tabular-nums"
                    style={{ color: 'var(--fl-text)' }}
                  >
                    {currentLimit?.enabled
                      ? `${limitUsedMinutes}m / ${limitTotalMinutes}m today`
                      : 'Off'}
                  </span>
                </span>
              </div>
              <button
                type="button"
                aria-label="Manage Daily Site Limits"
                onClick={() => void openOptions('limits')}
                className="shrink-0 cursor-pointer text-[11px] font-medium underline-offset-2 hover:underline"
                style={{ color: 'var(--fl-text-muted)' }}
              >
                Manage
              </button>
            </div>
            {currentLimit?.enabled ? (
              <div
                role="progressbar"
                aria-valuenow={Math.min(limitUsedMinutes, limitTotalMinutes)}
                aria-valuemin={0}
                aria-valuemax={limitTotalMinutes}
                aria-label={`${activePlatformMeta.name} daily limit progress`}
                className="h-[3px] w-full overflow-hidden rounded-full"
                style={{ backgroundColor: 'var(--fl-border)' }}
              >
                <div
                  className="h-full rounded-full transition-all"
                  style={{
                    width: `${limitPct}%`,
                    backgroundColor:
                      limitPct >= 80 ? 'var(--fl-warning)' : 'var(--fl-accent)',
                  }}
                />
              </div>
            ) : null}
          </div>

          {/* Whitelist-Only Mode (global or scheduled) */}
          {effectiveState?.whitelistOnlyMode?.enabled ||
          effectiveState?.activeScheduleWhitelistOnly ? (
            <div
              className="flex items-center justify-between gap-2 border-t px-2.5 py-2"
              style={{ borderColor: 'var(--fl-border)' }}
            >
              <div className="flex min-w-0 items-center gap-2">
                <ShieldCheck
                  className="h-3.5 w-3.5 shrink-0"
                  style={{ color: 'var(--fl-accent)' }}
                  aria-hidden="true"
                />
                <span
                  className="truncate text-[11.5px]"
                  style={{ color: 'var(--fl-text-muted)' }}
                >
                  Whitelist-Only:{' '}
                  <span style={{ color: 'var(--fl-text)' }}>
                    {`${
                      !effectiveState?.whitelistOnlyMode?.enabled &&
                      effectiveState?.activeScheduleWhitelistOnly
                        ? 'ON (Scheduled)'
                        : 'ON'
                    } · ${(effectiveState.domainExceptions ?? []).filter((e) => e.enabled).length} allowed`}
                  </span>
                </span>
              </div>
              <button
                type="button"
                aria-label="Manage Whitelist-Only Mode"
                onClick={() =>
                  void openOptions(
                    !effectiveState?.whitelistOnlyMode?.enabled &&
                      effectiveState?.activeScheduleWhitelistOnly
                      ? 'schedules'
                      : 'blocklist',
                  )
                }
                className="shrink-0 cursor-pointer text-[11px] font-medium underline-offset-2 hover:underline"
                style={{ color: 'var(--fl-text-muted)' }}
              >
                Manage
              </button>
            </div>
          ) : null}

          {/* Standalone Incognito-Mode Blocking (when enabled) */}
          {effectiveState?.incognitoBlocking?.enabled
            ? (() => {
                const inc = effectiveState.incognitoBlocking;
                const adultForcesClose = Boolean(
                  effectiveState.adultContent?.enabled &&
                    effectiveState.adultContent.blockIncognito,
                );
                const hasActiveScheduleOrStrictPomodoro = Boolean(
                  effectiveState.activeScheduleName ||
                    effectiveState.activeScheduleWhitelistOnly,
                );
                const waitingForSchedule =
                  !adultForcesClose &&
                  inc.blockDuringSchedulesOnly &&
                  !hasActiveScheduleOrStrictPomodoro;
                const effectiveMode = adultForcesClose
                  ? 'close_windows'
                  : inc.mode;
                const statusColor = effectiveState.isPaused
                  ? 'var(--fl-text-muted)'
                  : !incognitoAllowed && inc.warnWhenPermissionMissing
                    ? 'var(--fl-warning)'
                    : waitingForSchedule
                      ? 'var(--fl-text-muted)'
                      : 'var(--fl-accent)';
                const statusLabel = effectiveState.isPaused
                  ? 'Paused'
                  : !incognitoAllowed && inc.warnWhenPermissionMissing
                    ? 'Allow Incognito!'
                    : waitingForSchedule
                      ? 'Schedule only (idle)'
                      : effectiveMode === 'close_windows'
                        ? 'Auto-closing'
                        : effectiveMode === 'block_page'
                          ? 'Blocked page'
                          : 'Enforcing rules';

                return (
                  <div
                    className="flex items-center justify-between gap-2 border-t px-2.5 py-2"
                    style={{ borderColor: 'var(--fl-border)' }}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <ShieldCheck
                        className="h-3.5 w-3.5 shrink-0"
                        style={{ color: statusColor }}
                        aria-hidden="true"
                      />
                      <span
                        className="truncate text-[11.5px]"
                        style={{ color: 'var(--fl-text-muted)' }}
                      >
                        Incognito:{' '}
                        <span style={{ color: 'var(--fl-text)' }}>
                          {statusLabel}
                        </span>
                      </span>
                    </div>
                    <button
                      type="button"
                      aria-label="Manage Incognito-Mode Blocking"
                      onClick={() => void openOptions('incognito')}
                      className="shrink-0 cursor-pointer text-[11px] font-medium underline-offset-2 hover:underline"
                      style={{ color: 'var(--fl-text-muted)' }}
                    >
                      Manage
                    </button>
                  </div>
                );
              })()
            : null}

          {/* Adult Content Filter (when active) */}
          {effectiveState?.adultContent?.enabled ? (
            <div
              className="flex items-center justify-between gap-2 border-t px-2.5 py-2"
              style={{ borderColor: 'var(--fl-border)' }}
            >
              <div className="flex min-w-0 items-center gap-2">
                <ShieldBan
                  className="h-3.5 w-3.5 shrink-0"
                  style={{ color: 'var(--fl-danger)' }}
                  aria-hidden="true"
                />
                <span
                  className="truncate text-[11.5px]"
                  style={{ color: 'var(--fl-text-muted)' }}
                >
                  Adult Filter:{' '}
                  <span style={{ color: 'var(--fl-text)' }}>
                    {effectiveState.adultContent.blockIncognito
                      ? incognitoAllowed
                        ? 'ON · Incognito Blocked'
                        : 'ON · Allow Incognito'
                      : 'ON'}
                  </span>
                </span>
              </div>
              <button
                type="button"
                aria-label="Manage Adult Content Blocking"
                onClick={() => void openOptions('blocklist')}
                className="shrink-0 cursor-pointer text-[11px] font-medium underline-offset-2 hover:underline"
                style={{ color: 'var(--fl-text-muted)' }}
              >
                Manage
              </button>
            </div>
          ) : null}

          {/* Online Trackers (when monitoring enabled) */}
          {effectiveState?.trackingMonitor?.enabled !== false ? (
            <div
              className="flex items-center justify-between gap-2 border-t px-2.5 py-2"
              style={{ borderColor: 'var(--fl-border)' }}
            >
              <div className="flex min-w-0 items-center gap-2">
                <Eye
                  className="h-3.5 w-3.5 shrink-0"
                  style={{
                    color:
                      (trackerSnapshot?.totalRequests ?? 0) > 0
                        ? 'var(--fl-warning)'
                        : 'var(--fl-text-muted)',
                  }}
                  aria-hidden="true"
                />
                <span
                  className="truncate text-[11.5px]"
                  style={{ color: 'var(--fl-text-muted)' }}
                >
                  Trackers:{' '}
                  <span
                    className="tabular-nums"
                    style={{ color: 'var(--fl-text)' }}
                  >
                    {trackerSnapshot && trackerSnapshot.totalRequests > 0
                      ? trackerSnapshot.blockedRequests > 0
                        ? `${trackerSnapshot.blockedRequests}/${trackerSnapshot.totalRequests} blocked`
                        : `${trackerSnapshot.totalRequests} detected`
                      : 'None on this page'}
                  </span>
                </span>
              </div>
              <button
                type="button"
                aria-label="Manage Online Tracking Monitoring"
                onClick={() => void openOptions('tracking')}
                className="shrink-0 cursor-pointer text-[11px] font-medium underline-offset-2 hover:underline"
                style={{ color: 'var(--fl-text-muted)' }}
              >
                Manage
              </button>
            </div>
          ) : null}

          {/* Security Dashboard summary */}
          {(() => {
            const totalSecurityAlerts =
              unreadThreatAlerts + unreadEmailAlerts + unreadPiiAlerts;
            const threatsOff = effectiveState?.threatProtection?.enabled === false;
            const piiOff = effectiveState?.piiMonitor?.enabled === false;
            const emailOff = effectiveState?.emailMonitor?.enabled === false;
            const isPaused = effectiveState?.isPaused === true;
            const securityLabel = isPaused
              ? 'Paused'
              : totalSecurityAlerts > 0
                ? `${totalSecurityAlerts} alert${totalSecurityAlerts === 1 ? '' : 's'}`
                : threatsOff
                  ? 'At Risk'
                  : piiOff || emailOff
                    ? 'Attention'
                    : 'Protected';
            const securityColor = isPaused
              ? 'var(--fl-text-muted)'
              : totalSecurityAlerts > 0
                ? 'var(--fl-warning)'
                : threatsOff
                  ? 'var(--fl-danger)'
                  : piiOff || emailOff
                    ? 'var(--fl-warning)'
                    : 'var(--fl-accent)';
            return (
              <div
                className="flex items-center justify-between gap-2 border-t px-2.5 py-2"
                style={{ borderColor: 'var(--fl-border)' }}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <Shield
                    className="h-3.5 w-3.5 shrink-0"
                    style={{ color: securityColor }}
                    aria-hidden="true"
                  />
                  <span
                    className="truncate text-[11.5px]"
                    style={{ color: 'var(--fl-text-muted)' }}
                  >
                    Security:{' '}
                    <span
                      className="tabular-nums"
                      style={{ color: 'var(--fl-text)' }}
                    >
                      {securityLabel}
                    </span>
                  </span>
                </div>
                <button
                  type="button"
                  aria-label="Open Security Dashboard"
                  onClick={() => void openOptions('security')}
                  className="shrink-0 cursor-pointer text-[11px] font-medium underline-offset-2 hover:underline"
                  style={{ color: 'var(--fl-text-muted)' }}
                >
                  Dashboard
                </button>
              </div>
            );
          })()}

          {/* Threats (when protection enabled) */}
          {effectiveState?.threatProtection?.enabled !== false ? (
            <div
              className="flex items-center justify-between gap-2 border-t px-2.5 py-2"
              style={{ borderColor: 'var(--fl-border)' }}
            >
              <div className="flex min-w-0 items-center gap-2">
                <ShieldAlert
                  className="h-3.5 w-3.5 shrink-0"
                  style={{
                    color:
                      (threatSnapshot?.blockedCount ?? 0) +
                        (threatSnapshot?.detectedCount ?? 0) >
                      0
                        ? 'var(--fl-danger)'
                        : 'var(--fl-accent)',
                  }}
                  aria-hidden="true"
                />
                <span
                  className="truncate text-[11.5px]"
                  style={{ color: 'var(--fl-text-muted)' }}
                >
                  Threats:{' '}
                  <span
                    className="tabular-nums"
                    style={{ color: 'var(--fl-text)' }}
                  >
                    {threatSnapshot &&
                    threatSnapshot.blockedCount > 0 &&
                    threatSnapshot.detectedCount > 0
                      ? `${threatSnapshot.blockedCount} blocked · ${threatSnapshot.detectedCount} detected`
                      : threatSnapshot && threatSnapshot.blockedCount > 0
                        ? `${threatSnapshot.blockedCount} blocked`
                        : threatSnapshot && threatSnapshot.detectedCount > 0
                          ? `${threatSnapshot.detectedCount} detected`
                          : unreadThreatAlerts > 0
                            ? `${unreadThreatAlerts} alert${unreadThreatAlerts === 1 ? '' : 's'}`
                            : 'Protected'}
                  </span>
                </span>
              </div>
              <button
                type="button"
                aria-label="Manage Blocked Threat Monitoring"
                onClick={() => void openOptions('threats')}
                className="shrink-0 cursor-pointer text-[11px] font-medium underline-offset-2 hover:underline"
                style={{ color: 'var(--fl-text-muted)' }}
              >
                Manage
              </button>
            </div>
          ) : null}

          {/* Email Guard (when monitoring enabled) */}
          {effectiveState?.emailMonitor?.enabled !== false ? (
            <div
              className="flex items-center justify-between gap-2 border-t px-2.5 py-2"
              style={{ borderColor: 'var(--fl-border)' }}
            >
              <div className="flex min-w-0 items-center gap-2">
                <MailWarning
                  className="h-3.5 w-3.5 shrink-0"
                  style={{
                    color:
                      unreadEmailAlerts > 0
                        ? 'var(--fl-warning)'
                        : 'var(--fl-accent)',
                  }}
                  aria-hidden="true"
                />
                <span
                  className="truncate text-[11.5px]"
                  style={{ color: 'var(--fl-text-muted)' }}
                >
                  Email Guard:{' '}
                  <span
                    className="tabular-nums"
                    style={{ color: 'var(--fl-text)' }}
                  >
                    {unreadEmailAlerts > 0
                      ? `${unreadEmailAlerts} alert${unreadEmailAlerts === 1 ? '' : 's'}`
                      : 'Active'}
                  </span>
                </span>
              </div>
              <button
                type="button"
                aria-label="Manage Suspicious Email Monitoring"
                onClick={() => void openOptions('email')}
                className="shrink-0 cursor-pointer text-[11px] font-medium underline-offset-2 hover:underline"
                style={{ color: 'var(--fl-text-muted)' }}
              >
                Manage
              </button>
            </div>
          ) : null}

          {/* PII Guard (when monitoring enabled) */}
          {effectiveState?.piiMonitor?.enabled !== false ? (
            <div
              className="flex items-center justify-between gap-2 border-t px-2.5 py-2"
              style={{ borderColor: 'var(--fl-border)' }}
            >
              <div className="flex min-w-0 items-center gap-2">
                <ShieldCheck
                  className="h-3.5 w-3.5 shrink-0"
                  style={{
                    color:
                      unreadPiiAlerts > 0
                        ? 'var(--fl-danger)'
                        : 'var(--fl-accent)',
                  }}
                  aria-hidden="true"
                />
                <span
                  className="truncate text-[11.5px]"
                  style={{ color: 'var(--fl-text-muted)' }}
                >
                  PII Guard:{' '}
                  <span
                    className="tabular-nums"
                    style={{ color: 'var(--fl-text)' }}
                  >
                    {unreadPiiAlerts > 0
                      ? `${unreadPiiAlerts} alert${unreadPiiAlerts === 1 ? '' : 's'}`
                      : 'Active'}
                  </span>
                </span>
              </div>
              <button
                type="button"
                aria-label="Manage Personal Information Leak Monitoring"
                onClick={() => void openOptions('pii')}
                className="shrink-0 cursor-pointer text-[11px] font-medium underline-offset-2 hover:underline"
                style={{ color: 'var(--fl-text-muted)' }}
              >
                Manage
              </button>
            </div>
          ) : null}

          {/* Tamper Guard (when enabled) */}
          {effectiveState?.tamperProtection?.enabled
            ? (() => {
                const tp = effectiveState.tamperProtection;
                const hasActiveScheduleOrStrictPomodoro = Boolean(
                  effectiveState.activeScheduleName ||
                    effectiveState.activeScheduleWhitelistOnly,
                );
                const isArmed =
                  !tp.onlyWhileLockedOrScheduled ||
                  effectiveState.isFrictionLocked ||
                  hasActiveScheduleOrStrictPomodoro;
                const statusColor =
                  effectiveState.isPaused || !isArmed
                    ? 'var(--fl-text-muted)'
                    : 'var(--fl-accent)';
                const statusLabel = effectiveState.isPaused
                  ? 'Paused'
                  : isArmed
                    ? 'Armed'
                    : 'Standby';
                return (
                  <div
                    className="flex items-center justify-between gap-2 border-t px-2.5 py-2"
                    style={{ borderColor: 'var(--fl-border)' }}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <Lock
                        className="h-3.5 w-3.5 shrink-0"
                        style={{ color: statusColor }}
                        aria-hidden="true"
                      />
                      <span
                        className="truncate text-[11.5px]"
                        style={{ color: 'var(--fl-text-muted)' }}
                      >
                        Tamper Guard:{' '}
                        <span style={{ color: 'var(--fl-text)' }}>
                          {statusLabel}
                        </span>
                      </span>
                    </div>
                    <button
                      type="button"
                      aria-label="Manage Tamper Protection"
                      onClick={() => void openOptions('tamper')}
                      className="shrink-0 cursor-pointer text-[11px] font-medium underline-offset-2 hover:underline"
                      style={{ color: 'var(--fl-text-muted)' }}
                    >
                      Manage
                    </button>
                  </div>
                );
              })()
            : null}

          {/* Friction Lock */}
          <div
            className="flex items-center justify-between gap-2 border-t px-2.5 py-2"
            style={{ borderColor: 'var(--fl-border)' }}
          >
            <div className="flex min-w-0 items-center gap-2">
              <Lock
                className="h-3.5 w-3.5 shrink-0"
                style={{
                  color: frictionSummary.locked
                    ? 'var(--fl-warning)'
                    : 'var(--fl-text-muted)',
                }}
                aria-hidden="true"
              />
              <span
                className="truncate text-[11.5px]"
                style={{ color: 'var(--fl-text-muted)' }}
              >
                Friction Lock:{' '}
                <span style={{ color: 'var(--fl-text)' }}>
                  {frictionSummary.text}
                </span>
              </span>
            </div>
            <button
              type="button"
              aria-label="Manage Friction Lock"
              onClick={() => void openOptions('friction')}
              className="shrink-0 cursor-pointer text-[11px] font-medium underline-offset-2 hover:underline"
              style={{ color: 'var(--fl-text-muted)' }}
            >
              Manage
            </button>
          </div>
        </section>
      </div>

      {/* 6. Footer Metrics */}
      <footer
        className="flex items-center justify-between border-t pt-2.5"
        style={{ borderColor: 'var(--fl-border)' }}
      >
        <button
          type="button"
          onClick={() => void openOptions('reports')}
          className="flex w-full cursor-pointer items-center justify-between rounded px-1 py-0.5 text-left transition-colors hover:opacity-90"
        >
          <span
            className="tabular-nums text-[11.5px]"
            style={{ color: 'var(--fl-text-muted)' }}
          >
            {formatWeeklyFooterText(weeklySummary)}
          </span>
          <ArrowRight
            className="h-3.5 w-3.5 shrink-0"
            style={{ color: 'var(--fl-text-muted)' }}
            aria-hidden="true"
          />
        </button>
      </footer>

      {settings ? (
        <FrictionUnlockModal
          open={unlockModal.open}
          compact
          frictionLock={settings.frictionLock}
          actionLabel={unlockModal.actionLabel}
          now={now}
          onUnlocked={async () => {
            const retry = unlockModal.retry;
            setUnlockModal({ open: false });
            await loadSnapshot();
            if (retry) {
              await retry();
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
    </main>
  );
}

export default PopupApp;
