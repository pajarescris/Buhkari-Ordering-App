import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Loader2,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import {
  cancelAndroidUpdateDownload,
  canRequestUnknownSourcesInstall,
  CHECK_UPDATE_EVENT,
  cleanupCachedAndroidUpdates,
  clearDismissedUpdateVersion,
  downloadAndroidUpdate,
  fetchAppRelease,
  fetchLatestGithubReleaseForTarget,
  formatAndroidUpdaterError,
  formatApkBytes,
  getDismissedUpdateVersion,
  getInstalledAndroidAppInfo,
  installDownloadedAndroidApk,
  isBlockedPreviewApkUrl,
  isNativeAndroidPlatform,
  isUpdateAvailable,
  isUpdateMandatory,
  listenToAppForegroundResume,
  openUnknownSourcesInstallSettings,
  setDismissedUpdateVersion,
  subscribeToAppRelease,
  triggerManualAppUpdateCheck,
  type DownloadProgressPayload,
  type DownloadUpdateResult,
  type InstalledAndroidAppInfo,
} from '../lib/appUpdater';
import type { AppReleaseInfo } from '../types';

type UpdaterPhase =
  | 'idle'
  | 'prompt'
  | 'downloading'
  | 'needs_permission'
  | 'ready_to_install'
  | 'error';

const GITHUB_FALLBACK_CACHE_MS = 10 * 60 * 1000;

export function AppUpdatePrompt() {
  const isNativeAndroid = isNativeAndroidPlatform();
  const [installedInfo, setInstalledInfo] = useState<InstalledAndroidAppInfo | null>(null);
  const [activeRelease, setActiveRelease] = useState<AppReleaseInfo | null>(null);
  const [phase, setPhase] = useState<UpdaterPhase>('idle');
  const [progress, setProgress] = useState<DownloadProgressPayload>({
    progress: 0,
    bytesDownloaded: 0,
    totalBytes: 0,
    phase: 'connecting',
  });
  const [downloadedApk, setDownloadedApk] = useState<DownloadUpdateResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [manualStatusToast, setManualStatusToast] = useState<string | null>(null);

  const lastGithubCheckAtRef = useRef<number>(0);
  const awaitingPermissionReturnRef = useRef<boolean>(false);
  const downloadedApkRef = useRef<DownloadUpdateResult | null>(null);
  const installedInfoRef = useRef<InstalledAndroidAppInfo | null>(null);
  const activeReleaseRef = useRef<AppReleaseInfo | null>(null);

  downloadedApkRef.current = downloadedApk;
  installedInfoRef.current = installedInfo;
  activeReleaseRef.current = activeRelease;

  useEffect(() => {
    if (!manualStatusToast) return;
    const t = window.setTimeout(() => setManualStatusToast(null), 4500);
    return () => window.clearTimeout(t);
  }, [manualStatusToast]);

  const evaluateRelease = useCallback(
    async (
      info: InstalledAndroidAppInfo,
      firestoreRelease: AppReleaseInfo | null,
      options: { manual?: boolean } = {}
    ) => {
      if (!info.isNativeAndroid) return;

      let candidate = firestoreRelease;

      // Optional GitHub Releases lookup when configured on /appReleases/{target}
      if (
        firestoreRelease?.githubRepo &&
        firestoreRelease.autoCheckEnabled &&
        (options.manual || Date.now() - lastGithubCheckAtRef.current >= GITHUB_FALLBACK_CACHE_MS)
      ) {
        lastGithubCheckAtRef.current = Date.now();
        try {
          const ghMatch = await fetchLatestGithubReleaseForTarget(
            firestoreRelease.githubRepo,
            info.target
          );
          const previewUrlBlocked = isBlockedPreviewApkUrl(candidate?.apkUrl || '');
          if (
            ghMatch &&
            ghMatch.apkUrl &&
            (ghMatch.versionCode > (candidate?.latestVersionCode || 0) ||
              (previewUrlBlocked && ghMatch.versionCode >= (candidate?.latestVersionCode || 0)))
          ) {
            candidate = {
              ...firestoreRelease,
              latestVersionCode: ghMatch.versionCode,
              latestVersionName: ghMatch.versionName,
              apkUrl: ghMatch.apkUrl,
              apkFileName: ghMatch.apkFileName,
              apkSizeBytes: ghMatch.apkSizeBytes,
              apkSha256: ghMatch.apkSha256,
              githubReleaseTag: ghMatch.tagName,
              releaseNotes: ghMatch.releaseNotes || firestoreRelease.releaseNotes,
              publishedAtMs: ghMatch.publishedAtMs,
            };
          }
        } catch {
          // Ignore GitHub API offline/rate-limit errors silently; Firestore remains primary
        }
      }

      if (!isUpdateAvailable(info.versionCode, candidate)) {
        // Clean up any leftover cached update APKs once user is up to date
        void cleanupCachedAndroidUpdates();
        if (options.manual) {
          setManualStatusToast(
            `You are on the latest version (${info.versionName} · Build ${info.versionCode}).`
          );
        }
        return;
      }

      setActiveRelease(candidate);
      const mandatory = isUpdateMandatory(info.versionCode, candidate);
      const dismissedVersion = getDismissedUpdateVersion(info.target);

      if (!options.manual && !mandatory && dismissedVersion >= candidate.latestVersionCode) {
        return;
      }

      if (options.manual) {
        clearDismissedUpdateVersion(info.target);
      }

      setErrorMessage(null);
      setPhase((current) =>
        current === 'downloading' || current === 'needs_permission' || current === 'ready_to_install'
          ? current
          : 'prompt'
      );
    },
    []
  );

  // Initialize native version detection + real-time Firestore subscription + foreground checks
  useEffect(() => {
    if (!isNativeAndroid) return;

    let cancelled = false;
    let unsubFirestore: (() => void) | null = null;
    let unsubResume: (() => void) | null = null;

    const init = async () => {
      const info = await getInstalledAndroidAppInfo();
      if (cancelled) return;
      setInstalledInfo(info);

      unsubFirestore = subscribeToAppRelease(info.target, (release) => {
        if (!cancelled) {
          void evaluateRelease(info, release, { manual: false });
        }
      });

      unsubResume = listenToAppForegroundResume(async () => {
        if (cancelled) return;

        // If user just returned from Android Settings after granting "Install unknown apps", auto-install!
        if (awaitingPermissionReturnRef.current && downloadedApkRef.current) {
          const granted = await canRequestUnknownSourcesInstall();
          if (granted) {
            awaitingPermissionReturnRef.current = false;
            try {
              const res = await installDownloadedAndroidApk(downloadedApkRef.current.filePath);
              if (res.started) {
                setPhase('ready_to_install');
                return;
              }
            } catch (err) {
              setErrorMessage(formatAndroidUpdaterError(err));
              setPhase('error');
              return;
            }
          }
        }

        // Re-check installed info & release metadata on foreground resume
        const latestInstalled = await getInstalledAndroidAppInfo();
        if (cancelled) return;
        setInstalledInfo(latestInstalled);
        const rel = await fetchAppRelease(latestInstalled.target).catch(() => null);
        if (!cancelled && rel) {
          void evaluateRelease(latestInstalled, rel, { manual: false });
        }
      });
    };

    void init();

    return () => {
      cancelled = true;
      unsubFirestore?.();
      unsubResume?.();
    };
  }, [isNativeAndroid, evaluateRelease]);

  // Listen for manual "Check for Updates" triggers anywhere in the app
  useEffect(() => {
    if (!isNativeAndroid) return;
    const handleManualCheck = async () => {
      const info = installedInfoRef.current || (await getInstalledAndroidAppInfo());
      setInstalledInfo(info);
      setManualStatusToast('Checking for app updates...');
      try {
        const release = await fetchAppRelease(info.target);
        await evaluateRelease(info, release, { manual: true });
      } catch {
        setManualStatusToast('Unable to check for updates right now. Please try again online.');
      }
    };
    window.addEventListener(CHECK_UPDATE_EVENT, handleManualCheck);
    return () => window.removeEventListener(CHECK_UPDATE_EVENT, handleManualCheck);
  }, [isNativeAndroid, evaluateRelease]);

  const startDownloadAndInstall = async () => {
    const release = activeReleaseRef.current;
    const info = installedInfoRef.current;
    if (!release || !info) return;

    setErrorMessage(null);
    setPhase('downloading');
    setProgress({ progress: 0, bytesDownloaded: 0, totalBytes: release.apkSizeBytes || 0, phase: 'connecting' });

    try {
      const result = await downloadAndroidUpdate(
        {
          url: release.apkUrl,
          expectedSha256: release.apkSha256,
          expectedPackageName: info.packageName,
          versionCode: release.latestVersionCode,
          fileName: release.apkFileName,
        },
        (p) => {
          setProgress(p);
        }
      );

      setDownloadedApk(result);
      const installRes = await installDownloadedAndroidApk(result.filePath);
      if (installRes.needsPermission) {
        awaitingPermissionReturnRef.current = true;
        setPhase('needs_permission');
        return;
      }
      setPhase('ready_to_install');
    } catch (err) {
      setErrorMessage(formatAndroidUpdaterError(err));
      setPhase('error');
    }
  };

  const handleOpenPermissionSettings = async () => {
    awaitingPermissionReturnRef.current = true;
    try {
      await openUnknownSourcesInstallSettings();
    } catch (err) {
      setErrorMessage(formatAndroidUpdaterError(err));
      setPhase('error');
    }
  };

  const handleLaunchInstallerAgain = async () => {
    if (!downloadedApk) {
      await startDownloadAndInstall();
      return;
    }
    try {
      const res = await installDownloadedAndroidApk(downloadedApk.filePath);
      if (res.needsPermission) {
        awaitingPermissionReturnRef.current = true;
        setPhase('needs_permission');
      } else {
        setPhase('ready_to_install');
      }
    } catch (err) {
      setErrorMessage(formatAndroidUpdaterError(err));
      setPhase('error');
    }
  };

  const handleDismissOptional = () => {
    if (!activeRelease || !installedInfo) return;
    if (isUpdateMandatory(installedInfo.versionCode, activeRelease)) return;
    setDismissedUpdateVersion(installedInfo.target, activeRelease.latestVersionCode);
    setPhase('idle');
  };

  const handleCancelDownload = async () => {
    await cancelAndroidUpdateDownload();
    setPhase('prompt');
  };

  if (!isNativeAndroid) {
    return null;
  }

  const mandatory =
    installedInfo && activeRelease
      ? isUpdateMandatory(installedInfo.versionCode, activeRelease)
      : false;

  return (
    <>
      {manualStatusToast && phase === 'idle' && (
        <div className="fixed bottom-24 md:bottom-6 left-4 right-4 md:left-auto md:right-6 md:w-96 z-[80] bg-[#141416] border border-amber-500/40 text-white rounded-2xl px-4 py-3 shadow-2xl flex items-center justify-between gap-3">
          <span className="text-xs font-medium text-zinc-100">{manualStatusToast}</span>
          <button
            type="button"
            onClick={() => setManualStatusToast(null)}
            aria-label="Close update status"
            className="text-zinc-400 hover:text-white p-1"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {phase !== 'idle' && activeRelease && installedInfo && (
        <div className="fixed inset-0 z-[90] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-[#141416] border border-amber-500/35 text-white shadow-2xl overflow-hidden">
            {/* Header */}
            <div className="bg-gradient-to-r from-[#991B1B] via-[#7F1D1D] to-[#141416] px-5 py-4 flex items-start justify-between gap-3 border-b border-white/10">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-amber-400 text-[#141416] flex items-center justify-center shrink-0 shadow">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
                    {mandatory ? 'Required App Update' : 'App Update Available'}
                  </p>
                  <h2 className="font-display text-lg font-bold text-white leading-tight">
                    {activeRelease.appName}
                  </h2>
                </div>
              </div>
              {!mandatory && phase !== 'downloading' && (
                <button
                  type="button"
                  onClick={handleDismissOptional}
                  aria-label="Dismiss update prompt"
                  className="p-1.5 rounded-xl text-white/75 hover:text-white hover:bg-white/10"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Body */}
            <div className="p-5 space-y-4">
              {/* Version Comparison */}
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="rounded-xl bg-white/5 border border-white/10 p-3">
                  <p className="text-zinc-400 text-[11px]">Installed Version</p>
                  <p className="font-bold text-zinc-100 mt-0.5 font-mono">
                    v{installedInfo.versionName} (#{installedInfo.versionCode})
                  </p>
                </div>
                <div className="rounded-xl bg-amber-500/15 border border-amber-400/40 p-3">
                  <p className="text-amber-300 text-[11px]">Latest Version</p>
                  <p className="font-bold text-white mt-0.5 font-mono">
                    v{activeRelease.latestVersionName} (#{activeRelease.latestVersionCode})
                  </p>
                </div>
              </div>

              {/* Release Notes */}
              {activeRelease.releaseNotes && (
                <div className="rounded-xl bg-white/5 border border-white/10 p-3.5 space-y-1">
                  <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                    <span>What&apos;s New</span>
                    {activeRelease.apkSizeBytes > 0 && (
                      <span className="font-mono text-amber-300">
                        {formatApkBytes(activeRelease.apkSizeBytes)}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-zinc-200 leading-relaxed whitespace-pre-line max-h-32 overflow-y-auto">
                    {activeRelease.releaseNotes}
                  </p>
                </div>
              )}

              {/* Data Preservation Guarantee */}
              <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-emerald-200">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>
                  Installs directly over your current app — your existing account session, saved
                  addresses, and settings stay intact.
                </span>
              </div>

              {/* Phase-specific controls */}
              {phase === 'downloading' && (
                <div className="space-y-2.5 pt-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-amber-300 font-semibold flex items-center gap-1.5">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      {progress.phase === 'verifying'
                        ? 'Verifying APK signature & SHA-256...'
                        : progress.phase === 'connecting'
                        ? 'Connecting to update server...'
                        : 'Downloading update...'}
                    </span>
                    <span className="font-mono font-bold text-white">{progress.progress}%</span>
                  </div>
                  <div className="w-full h-2.5 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-[#D4AF37] to-amber-300 transition-all duration-150"
                      style={{ width: `${Math.max(4, progress.progress)}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-zinc-400 font-mono">
                    <span>
                      {formatApkBytes(progress.bytesDownloaded)}
                      {progress.totalBytes > 0 ? ` / ${formatApkBytes(progress.totalBytes)}` : ''}
                    </span>
                    <button
                      type="button"
                      onClick={handleCancelDownload}
                      className="text-zinc-300 hover:text-white underline font-sans"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {phase === 'needs_permission' && (
                <div className="rounded-xl bg-amber-500/15 border border-amber-400/40 p-3.5 space-y-2.5">
                  <div className="flex items-start gap-2.5 text-xs text-amber-100">
                    <Settings className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold text-white">One-Time Permission Needed</p>
                      <p className="text-zinc-300 mt-0.5 leading-relaxed">
                        Enable <strong>&ldquo;Allow from this source&rdquo;</strong> in Android
                        Settings so Bailen Food Hub can install updates automatically. Come back here
                        after enabling and installation will continue automatically.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-col gap-2">
                    <button
                      type="button"
                      onClick={handleOpenPermissionSettings}
                      className="w-full min-h-[44px] rounded-xl bg-amber-400 hover:bg-amber-300 text-[#141416] text-xs font-extrabold flex items-center justify-center gap-2"
                    >
                      <Settings className="w-4 h-4" />
                      <span>Open Update Permission Settings</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleLaunchInstallerAgain}
                      className="w-full min-h-[40px] rounded-xl border border-white/15 hover:bg-white/10 text-xs font-semibold text-zinc-200"
                    >
                      I&apos;ve Allowed It — Install Now
                    </button>
                  </div>
                </div>
              )}

              {phase === 'ready_to_install' && (
                <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/40 p-3.5 space-y-2.5">
                  <div className="flex items-start gap-2.5 text-xs text-emerald-100">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold text-white">Update Verified &amp; Ready</p>
                      <p className="text-zinc-300 mt-0.5 leading-relaxed">
                        Tap <strong>Update / Install</strong> on the Android prompt. If you closed it,
                        tap the button below to re-open the installer.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleLaunchInstallerAgain}
                    className="w-full min-h-[44px] rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#141416] text-xs font-extrabold flex items-center justify-center gap-2"
                  >
                    <Download className="w-4 h-4" />
                    <span>Install Update Now</span>
                  </button>
                </div>
              )}

              {phase === 'error' && errorMessage && (
                <div className="rounded-xl bg-red-500/15 border border-red-400/40 p-3.5 space-y-2">
                  <div className="flex items-start gap-2 text-xs text-red-100">
                    <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                    <p className="leading-relaxed">{errorMessage}</p>
                  </div>
                </div>
              )}

              {(phase === 'prompt' || phase === 'error') && (
                <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={startDownloadAndInstall}
                    className="flex-1 min-h-[46px] px-4 rounded-xl bg-gradient-to-r from-[#D4AF37] to-[#B48A1E] hover:brightness-105 text-[#141416] text-xs font-extrabold flex items-center justify-center gap-2 shadow-lg"
                  >
                    <Download className="w-4 h-4" />
                    <span>{phase === 'error' ? 'Try Update Again' : 'Download & Install Update'}</span>
                  </button>
                  {!mandatory && (
                    <button
                      type="button"
                      onClick={handleDismissOptional}
                      className="min-h-[46px] px-4 rounded-xl border border-white/15 hover:bg-white/10 text-xs font-semibold text-zinc-300"
                    >
                      Later
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/**
 * Compact version + "Check for Updates" card shown inside native Android APK Settings/Account views.
 * Renders nothing on web browsers so the web layout remains clean and unchanged.
 */
export function AppVersionUpdateCard({ dark = false }: { dark?: boolean }) {
  const isNativeAndroid = isNativeAndroidPlatform();
  const [info, setInfo] = useState<InstalledAndroidAppInfo | null>(null);
  const [latestRelease, setLatestRelease] = useState<AppReleaseInfo | null>(null);

  useEffect(() => {
    if (!isNativeAndroid) return;
    let active = true;
    let unsub: (() => void) | null = null;
    void getInstalledAndroidAppInfo().then((installed) => {
      if (!active) return;
      setInfo(installed);
      unsub = subscribeToAppRelease(installed.target, (rel) => {
        if (active) setLatestRelease(rel);
      });
    });
    return () => {
      active = false;
      unsub?.();
    };
  }, [isNativeAndroid]);

  if (!isNativeAndroid || !info) {
    return null;
  }

  const hasUpdate = isUpdateAvailable(info.versionCode, latestRelease);

  return (
    <div
      className={
        dark
          ? 'rounded-2xl bg-[#1A1A1E] border border-zinc-800 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3'
          : 'rounded-2xl bg-zinc-50 border border-zinc-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3'
      }
    >
      <div className="space-y-0.5">
        <div className="flex items-center gap-2">
          <p className={dark ? 'text-xs font-bold text-white' : 'text-xs font-bold text-zinc-900'}>
            Android App Version
          </p>
          {hasUpdate && (
            <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-500 text-[10px] font-bold">
              Update v{latestRelease?.latestVersionName} Ready
            </span>
          )}
        </div>
        <p className={dark ? 'text-[11px] text-zinc-400 font-mono' : 'text-[11px] text-zinc-500 font-mono'}>
          v{info.versionName} (Build {info.versionCode}) · {info.packageName}
        </p>
      </div>
      <button
        type="button"
        onClick={triggerManualAppUpdateCheck}
        className={
          hasUpdate
            ? 'min-h-[40px] px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#141416] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shrink-0'
            : dark
            ? 'min-h-[40px] px-4 rounded-xl border border-zinc-700 hover:bg-zinc-800 text-zinc-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0'
            : 'min-h-[40px] px-4 rounded-xl border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-800 text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0'
        }
      >
        <RefreshCw className="w-3.5 h-3.5" />
        <span>{hasUpdate ? 'Update Now' : 'Check for Updates'}</span>
      </button>
    </div>
  );
}
