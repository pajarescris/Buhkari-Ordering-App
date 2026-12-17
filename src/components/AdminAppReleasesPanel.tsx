import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  GitBranch,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Upload,
} from 'lucide-react';
import {
  fetchLatestGithubReleaseForTarget,
  formatApkBytes,
  isBlockedPreviewApkUrl,
  publishAppRelease,
  subscribeToAllAppReleases,
  TARGET_METADATA,
  uploadApkToStorage,
} from '../lib/appUpdater';
import { formatDateTime } from '../lib/catalog';
import { formatUserFriendlyError } from '../lib/firebase';
import type { AndroidAppTarget, AppReleaseInfo } from '../types';
import { AppVersionUpdateCard } from './AppUpdatePrompt';

interface AdminAppReleasesPanelProps {
  adminUid: string;
  onNotify: (text: string, tone?: 'success' | 'error') => void;
}

const TARGET_TABS: { target: AndroidAppTarget; label: string; subtitle: string }[] = [
  { target: 'customer', label: 'Customer APK', subtitle: 'com.buhkarihouse.delivery' },
  { target: 'rider', label: 'Rider APK', subtitle: 'com.buhkarihouse.rider' },
  { target: 'admin', label: 'Admin APK', subtitle: 'com.buhkarihouse.admin' },
];

interface DraftFormState {
  latestVersionCode: string;
  latestVersionName: string;
  minSupportedVersionCode: string;
  forceUpdate: boolean;
  autoCheckEnabled: boolean;
  apkUrl: string;
  apkFileName: string;
  apkSizeBytes: number;
  apkSha256: string;
  signingCertSha256: string;
  githubRepo: string;
  githubReleaseTag: string;
  releaseNotes: string;
}

function buildFormFromRelease(
  target: AndroidAppTarget,
  release: AppReleaseInfo | null
): DraftFormState {
  if (!release) {
    return {
      latestVersionCode: '1',
      latestVersionName: '1.0.1',
      minSupportedVersionCode: '1',
      forceUpdate: false,
      autoCheckEnabled: true,
      apkUrl: '',
      apkFileName: `${TARGET_METADATA[target].apkFilePrefix}-debug-v1.0.1.apk`,
      apkSizeBytes: 0,
      apkSha256: '',
      signingCertSha256: '',
      githubRepo: '',
      githubReleaseTag: '',
      releaseNotes:
        'Performance improvements, bug fixes, and faster delivery tracking. Your data and login session stay intact.',
    };
  }
  return {
    latestVersionCode: String(release.latestVersionCode),
    latestVersionName: release.latestVersionName,
    minSupportedVersionCode: String(release.minSupportedVersionCode),
    forceUpdate: release.forceUpdate,
    autoCheckEnabled: release.autoCheckEnabled,
    apkUrl: release.apkUrl,
    apkFileName: release.apkFileName,
    apkSizeBytes: release.apkSizeBytes,
    apkSha256: release.apkSha256,
    signingCertSha256: release.signingCertSha256,
    githubRepo: release.githubRepo,
    githubReleaseTag: release.githubReleaseTag,
    releaseNotes: release.releaseNotes,
  };
}

export function AdminAppReleasesPanel({ adminUid, onNotify }: AdminAppReleasesPanelProps) {
  const [selectedTarget, setSelectedTarget] = useState<AndroidAppTarget>('customer');
  const [releases, setReleases] = useState<Record<AndroidAppTarget, AppReleaseInfo | null>>({
    customer: null,
    rider: null,
    admin: null,
  });
  const [form, setForm] = useState<DraftFormState>(() => buildFormFromRelease('customer', null));
  const [uploadingApk, setUploadingApk] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [fetchingGithub, setFetchingGithub] = useState(false);
  const [githubToken, setGithubToken] = useState('');
  const [savingRelease, setSavingRelease] = useState(false);

  useEffect(() => {
    const unsub = subscribeToAllAppReleases((next) => {
      setReleases(next);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    setForm(buildFormFromRelease(selectedTarget, releases[selectedTarget]));
  }, [selectedTarget, releases]);

  const currentPublished = releases[selectedTarget];
  const targetMeta = TARGET_METADATA[selectedTarget];

  const handleSelectApkFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadingApk(true);
    setUploadPercent(0);
    try {
      const uploaded = await uploadApkToStorage(
        selectedTarget,
        file,
        (pct) => {
          setUploadPercent(pct);
        },
        {
          githubRepo: form.githubRepo,
          githubToken,
        }
      );

      const verMatch = file.name.match(/v?(\d+)\.(\d+)\.(\d+)/i);
      const parsedCode = verMatch
        ? Math.max(1, Number.parseInt(verMatch[3], 10))
        : Math.max(1, (Number.parseInt(form.latestVersionCode, 10) || 1) + 1);
      const parsedName = verMatch
        ? `${verMatch[1]}.${verMatch[2]}.${verMatch[3]}`
        : `1.0.${parsedCode}`;

      setForm((prev) => ({
        ...prev,
        apkUrl: uploaded.downloadUrl,
        apkFileName: uploaded.fileName,
        apkSizeBytes: uploaded.sizeBytes,
        apkSha256: uploaded.sha256 || prev.apkSha256,
        latestVersionCode: String(parsedCode),
        latestVersionName: parsedName,
      }));
      const hostLabel =
        uploaded.storageProvider === 'github_release'
          ? 'GitHub Releases'
          : uploaded.storageProvider === 'server_uploads'
          ? 'app hosting storage'
          : 'Firebase Storage';
      onNotify(
        `Uploaded ${file.name} (${formatApkBytes(uploaded.sizeBytes)}) to ${hostLabel}. Review version details and click Publish Update.`,
        'success'
      );
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setUploadingApk(false);
    }
  };

  const handleFetchFromGithub = async () => {
    const repo = form.githubRepo.trim();
    if (!repo || !repo.includes('/')) {
      onNotify(
        'Enter a GitHub repository in owner/repo format (or paste its GitHub URL) first.',
        'error'
      );
      return;
    }

    setFetchingGithub(true);
    try {
      const match = await fetchLatestGithubReleaseForTarget(repo, selectedTarget, githubToken);
      if (!match) {
        onNotify(
          `No .apk release asset matching "${targetMeta.apkFilePrefix}" was found in ${repo}.`,
          'error'
        );
        return;
      }

      setForm((prev) => ({
        ...prev,
        latestVersionCode: String(match.versionCode),
        latestVersionName: match.versionName,
        apkUrl: match.apkUrl,
        apkFileName: match.apkFileName,
        apkSizeBytes: match.apkSizeBytes,
        apkSha256: match.apkSha256 || prev.apkSha256,
        githubReleaseTag: match.tagName,
        releaseNotes: match.releaseNotes || prev.releaseNotes,
      }));
      const sourceLabel =
        match.source === 'github_actions_artifact'
          ? 'GitHub Actions Artifacts'
          : 'GitHub Releases';
      onNotify(
        `Loaded ${match.apkFileName} (v${match.versionName} · Build ${match.versionCode}) from ${sourceLabel}.`,
        'success'
      );
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setFetchingGithub(false);
    }
  };

  const handleSaveRelease = async (e: React.FormEvent) => {
    e.preventDefault();
    const versionCode = Number.parseInt(form.latestVersionCode, 10);
    const minSupported = Number.parseInt(form.minSupportedVersionCode, 10) || 1;
    if (!Number.isFinite(versionCode) || versionCode < 1) {
      onNotify('Version Code must be a whole number >= 1.', 'error');
      return;
    }
    if (form.autoCheckEnabled && !form.apkUrl.trim().startsWith('https://')) {
      onNotify('Enter a valid HTTPS APK download URL (or sync from GitHub Releases below).', 'error');
      return;
    }
    if (isBlockedPreviewApkUrl(form.apkUrl)) {
      onNotify(
        'This release still points to an AI Studio preview URL (ais-dev / ais-pre) that phones cannot download. Click "Fetch Latest" under Sync from GitHub Releases first, then publish.',
        'error'
      );
      return;
    }

    setSavingRelease(true);
    try {
      await publishAppRelease({
        target: selectedTarget,
        latestVersionCode: versionCode,
        latestVersionName: form.latestVersionName.trim() || `1.0.${versionCode}`,
        minSupportedVersionCode: Math.max(1, Math.min(versionCode, minSupported)),
        forceUpdate: form.forceUpdate,
        autoCheckEnabled: form.autoCheckEnabled,
        apkUrl: form.apkUrl.trim(),
        apkFileName: form.apkFileName.trim(),
        apkSizeBytes: form.apkSizeBytes,
        apkSha256: form.apkSha256.trim(),
        signingCertSha256: form.signingCertSha256.trim(),
        githubRepo: form.githubRepo.trim(),
        githubReleaseTag: form.githubReleaseTag.trim(),
        releaseNotes: form.releaseNotes.trim(),
        adminUid,
      });
      onNotify(
        `Published ${targetMeta.appName} v${form.latestVersionName.trim() || `1.0.${versionCode}`} (#${versionCode}) for automatic in-app updates.`,
        'success'
      );
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setSavingRelease(false);
    }
  };

  return (
    <section className="max-w-4xl bg-white border border-zinc-200 rounded-2xl p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-[#991B1B] text-white flex items-center justify-center shrink-0">
            <Smartphone className="w-5 h-5" />
          </div>
          <div>
            <h1 className="font-display text-2xl font-bold text-zinc-900">
              Android Automatic Updates &amp; APK Releases
            </h1>
            <p className="text-sm text-zinc-600 mt-1">
              Publish a newer APK version below so Customer, Rider, and Admin Android apps
              automatically detect, download, verify, and install updates in-place without
              uninstalling or clearing user sessions.
            </p>
          </div>
        </div>
      </div>

      {/* Shown when Admin opens Admin Panel inside the Admin Android APK */}
      <AppVersionUpdateCard />

      {/* Target Switcher */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        {TARGET_TABS.map((tab) => {
          const active = selectedTarget === tab.target;
          const published = releases[tab.target];
          return (
            <button
              key={tab.target}
              type="button"
              onClick={() => setSelectedTarget(tab.target)}
              className={`text-left rounded-xl border p-3.5 transition-all ${
                active
                  ? 'border-[#991B1B] bg-red-50/60 ring-2 ring-[#991B1B]/15'
                  : 'border-zinc-200 bg-zinc-50 hover:bg-zinc-100'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-zinc-900">{tab.label}</span>
                {published && published.apkUrl ? (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold font-mono">
                    v{published.latestVersionName} (#{published.latestVersionCode})
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full bg-zinc-200 text-zinc-600 text-[10px] font-semibold">
                    Not published
                  </span>
                )}
              </div>
              <p className="text-[11px] font-mono text-zinc-500 mt-1 truncate">{tab.subtitle}</p>
            </button>
          );
        })}
      </div>

      {/* Keystore & Session Preservation Notice */}
      <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-4 flex items-start gap-3 text-xs text-emerald-900">
        <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <p className="font-bold">Zero-Data-Loss In-Place Upgrades Guaranteed</p>
          <p className="leading-relaxed text-emerald-800">
            Every APK built by our GitHub workflows keeps the exact same package ID (
            <code className="font-mono bg-white/70 px-1 rounded">{targetMeta.packageName}</code>) and
            persistent signing keystore (<code className="font-mono bg-white/70 px-1 rounded">buhkari-android-debug-keystore-v1</code>{' '}
            or release keystore). Before Android installs an update, the app verifies the APK
            package ID, SHA-256 checksum, and matching signing certificate so saved carts,
            addresses, settings, and Firebase logins remain intact.
          </p>
        </div>
      </div>

      {/* Current Live Status */}
      {currentPublished && currentPublished.apkUrl && (
        <div className="rounded-xl bg-zinc-50 border border-zinc-200 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="space-y-0.5">
            <p className="font-bold text-zinc-900 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              <span>
                Live Release: v{currentPublished.latestVersionName} (Version Code{' '}
                {currentPublished.latestVersionCode})
              </span>
            </p>
            <p className="text-zinc-500">
              {currentPublished.apkFileName || 'APK'} ·{' '}
              {formatApkBytes(currentPublished.apkSizeBytes)} · Updated{' '}
              {currentPublished.updatedAt ? formatDateTime(currentPublished.updatedAt) : 'recently'}
            </p>
          </div>
          <a
            href={currentPublished.apkUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-zinc-300 bg-white text-zinc-800 font-semibold hover:bg-zinc-100"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Test APK Link</span>
          </a>
        </div>
      )}

      {/* Blocked AI Studio Preview URL Warning */}
      {(isBlockedPreviewApkUrl(form.apkUrl) ||
        isBlockedPreviewApkUrl(currentPublished?.apkUrl || '')) && (
        <div className="rounded-xl bg-red-50 border border-red-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-red-900">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-bold">Un-downloadable Preview Link Detected (Causes SHA-256 Error)</p>
              <p className="text-red-800 leading-relaxed">
                This release currently points to an <code className="font-mono">ais-dev</code> or{' '}
                <code className="font-mono">ais-pre</code> preview URL, which requires Google
                browser cookies so Android phones receive a login page instead of the APK. Click{' '}
                <strong>Fix via GitHub Releases</strong> and publish to restore automatic updates.
              </p>
            </div>
          </div>
          {form.githubRepo.trim().includes('/') && (
            <button
              type="button"
              disabled={fetchingGithub}
              onClick={handleFetchFromGithub}
              className="min-h-[40px] px-3.5 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white font-bold inline-flex items-center justify-center gap-1.5 shrink-0"
            >
              {fetchingGithub ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>Fix via GitHub Releases</span>
            </button>
          )}
        </div>
      )}

      {/* Upload / GitHub Fetch Tools */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Upload APK directly to Firebase Storage */}
        <div className="rounded-xl border border-zinc-200 p-4 space-y-3 bg-zinc-50/70">
          <p className="text-xs font-bold uppercase tracking-wider text-zinc-700 flex items-center gap-1.5">
            <Upload className="w-3.5 h-3.5 text-[#991B1B]" />
            <span>Option 1: Upload APK File</span>
          </p>
          <p className="text-xs text-zinc-600 leading-relaxed">
            Upload your built <code className="font-mono">.apk</code> from{' '}
            <code className="font-mono">{targetMeta.workflowFile}</code> directly to Firebase
            Storage. Version code and SHA-256 are detected automatically.
          </p>
          <label className="inline-flex items-center justify-center gap-2 w-full min-h-[44px] px-4 rounded-xl bg-[#141416] hover:bg-zinc-800 text-white text-xs font-bold cursor-pointer transition-colors">
            {uploadingApk ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Uploading APK... {uploadPercent}%</span>
              </>
            ) : (
              <>
                <Upload className="w-4 h-4" />
                <span>Choose &amp; Upload .apk File</span>
              </>
            )}
            <input
              type="file"
              accept=".apk,application/vnd.android.package-archive"
              disabled={uploadingApk}
              onChange={handleSelectApkFile}
              className="sr-only"
            />
          </label>
          {uploadingApk && (
            <div className="w-full h-2 rounded-full bg-zinc-200 overflow-hidden">
              <div
                className="h-full bg-[#991B1B] transition-all duration-150"
                style={{ width: `${Math.max(5, uploadPercent)}%` }}
              />
            </div>
          )}
        </div>

        {/* Fetch from GitHub Releases */}
        <div className="rounded-xl border border-zinc-200 p-4 space-y-3 bg-zinc-50/70">
          <p className="text-xs font-bold uppercase tracking-wider text-zinc-700 flex items-center gap-1.5">
            <GitBranch className="w-3.5 h-3.5 text-[#991B1B]" />
            <span>Option 2: Sync from GitHub Releases</span>
          </p>
          <p className="text-xs text-zinc-600 leading-relaxed">
            Enter <code className="font-mono">owner/repo</code> (or full GitHub URL) to pull the
            latest APK release or Actions build automatically.
          </p>
          <div className="flex gap-2">
            <input
              type="text"
              value={form.githubRepo}
              onChange={(e) => setForm((prev) => ({ ...prev, githubRepo: e.target.value }))}
              placeholder="owner/bailen-food-hub"
              className="flex-1 min-h-[42px] px-3 rounded-xl border border-zinc-300 bg-white text-xs font-mono focus:outline-none focus:border-[#991B1B]"
            />
            <button
              type="button"
              disabled={fetchingGithub}
              onClick={handleFetchFromGithub}
              className="min-h-[42px] px-3.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-[#141416] text-xs font-extrabold inline-flex items-center gap-1.5 shrink-0"
            >
              {fetchingGithub ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>Fetch Latest</span>
            </button>
          </div>
          <input
            type="password"
            autoComplete="off"
            value={githubToken}
            onChange={(e) => setGithubToken(e.target.value)}
            placeholder="Optional GitHub Token (needed for private repos or Actions artifacts)"
            className="w-full min-h-[38px] px-3 rounded-xl border border-zinc-300 bg-white text-[11px] font-mono focus:outline-none focus:border-[#991B1B]"
          />
        </div>
      </div>

      {/* Release Configuration Form */}
      <form onSubmit={handleSaveRelease} className="space-y-4 pt-2 border-t border-zinc-200">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-zinc-700">
              Latest Version Code (Build #)
            </span>
            <input
              type="number"
              min={1}
              required
              value={form.latestVersionCode}
              onChange={(e) => setForm((prev) => ({ ...prev, latestVersionCode: e.target.value }))}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-zinc-300 text-sm font-mono focus:outline-none focus:border-[#991B1B]"
            />
            <span className="text-[11px] text-zinc-500 block">
              Must be higher than installed APK build number
            </span>
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-semibold text-zinc-700">Version Name</span>
            <input
              type="text"
              required
              value={form.latestVersionName}
              onChange={(e) => setForm((prev) => ({ ...prev, latestVersionName: e.target.value }))}
              placeholder="1.0.25"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-zinc-300 text-sm font-mono focus:outline-none focus:border-[#991B1B]"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-semibold text-zinc-700">Min Supported Build #</span>
            <input
              type="number"
              min={1}
              required
              value={form.minSupportedVersionCode}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, minSupportedVersionCode: e.target.value }))
              }
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-zinc-300 text-sm font-mono focus:outline-none focus:border-[#991B1B]"
            />
            <span className="text-[11px] text-zinc-500 block">
              Builds below this require mandatory update
            </span>
          </label>
        </div>

        <label className="block space-y-1">
          <span className="text-xs font-semibold text-zinc-700">Direct HTTPS APK Download URL</span>
          <input
            type="url"
            value={form.apkUrl}
            onChange={(e) => setForm((prev) => ({ ...prev, apkUrl: e.target.value }))}
            placeholder="https://firebasestorage.googleapis.com/... or https://github.com/.../releases/download/..."
            className="w-full min-h-[44px] px-3.5 rounded-xl border border-zinc-300 text-xs font-mono focus:outline-none focus:border-[#991B1B]"
          />
        </label>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-zinc-700">APK File Name</span>
            <input
              type="text"
              value={form.apkFileName}
              onChange={(e) => setForm((prev) => ({ ...prev, apkFileName: e.target.value }))}
              placeholder={`${targetMeta.apkFilePrefix}-debug-v1.0.25.apk`}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-zinc-300 text-xs font-mono focus:outline-none focus:border-[#991B1B]"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-semibold text-zinc-700">
              APK File SHA-256 Checksum (Optional)
            </span>
            <input
              type="text"
              value={form.apkSha256}
              onChange={(e) => setForm((prev) => ({ ...prev, apkSha256: e.target.value }))}
              placeholder="Auto-filled on upload or from GitHub summary"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-zinc-300 text-xs font-mono focus:outline-none focus:border-[#991B1B]"
            />
          </label>
        </div>

        <label className="block space-y-1">
          <span className="text-xs font-semibold text-zinc-700">Release Notes (Shown to Users)</span>
          <textarea
            rows={3}
            maxLength={1500}
            value={form.releaseNotes}
            onChange={(e) => setForm((prev) => ({ ...prev, releaseNotes: e.target.value }))}
            placeholder="Describe bug fixes, speed improvements, or new features..."
            className="w-full p-3.5 rounded-xl border border-zinc-300 text-xs focus:outline-none focus:border-[#991B1B]"
          />
        </label>

        <div className="flex flex-wrap gap-5 pt-1">
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-zinc-800 cursor-pointer">
            <input
              type="checkbox"
              checked={form.autoCheckEnabled}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, autoCheckEnabled: e.target.checked }))
              }
              className="w-4 h-4 accent-[#991B1B] rounded"
            />
            <span>Enable automatic update prompts for {targetMeta.appName}</span>
          </label>

          <label className="inline-flex items-center gap-2 text-xs font-semibold text-zinc-800 cursor-pointer">
            <input
              type="checkbox"
              checked={form.forceUpdate}
              onChange={(e) => setForm((prev) => ({ ...prev, forceUpdate: e.target.checked }))}
              className="w-4 h-4 accent-[#991B1B] rounded"
            />
            <span>Mandatory update (prevent dismissing prompt)</span>
          </label>
        </div>

        <div className="flex items-center justify-end gap-3 pt-2">
          <button
            type="submit"
            disabled={savingRelease || uploadingApk}
            className="min-h-[46px] px-6 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-60 text-white text-sm font-bold inline-flex items-center gap-2 shadow-sm"
          >
            {savingRelease ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <CheckCircle2 className="w-4 h-4" />
            )}
            <span>
              {savingRelease ? 'Publishing Update...' : `Publish ${targetMeta.appName} Update`}
            </span>
          </button>
        </div>
      </form>
    </section>
  );
}
