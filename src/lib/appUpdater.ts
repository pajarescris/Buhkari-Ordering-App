import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytesResumable } from 'firebase/storage';
import { db, storage } from './firebase';
import type { AndroidAppTarget, AppReleaseInfo } from '../types';

export interface InstalledAndroidAppInfo {
  packageName: string;
  versionCode: number;
  versionName: string;
  signingCertSha256: string;
  canRequestPackageInstalls: boolean;
  sdkInt: number;
  isNativeAndroid: boolean;
  target: AndroidAppTarget;
}

export interface DownloadProgressPayload {
  progress: number;
  bytesDownloaded: number;
  totalBytes: number;
  phase: 'connecting' | 'downloading' | 'verifying' | 'verified';
}

export interface DownloadUpdateResult {
  filePath: string;
  fileName: string;
  sha256: string;
  bytesDownloaded: number;
  archiveVersionCode: number;
  archiveVersionName: string;
  signatureMatched: boolean;
  signingCertSha256: string;
}

export interface InstallUpdateResult {
  started: boolean;
  needsPermission: boolean;
}

interface AppUpdaterNativePlugin {
  getInstalledAppInfo(): Promise<Omit<InstalledAndroidAppInfo, 'isNativeAndroid' | 'target'>>;
  canRequestPackageInstalls(): Promise<{ granted: boolean }>;
  openUnknownSourcesSettings(): Promise<{ opened: boolean }>;
  cancelDownload(): Promise<{ cancelled: boolean }>;
  cleanupOldUpdates(): Promise<{ deletedCount: number }>;
  downloadUpdate(options: {
    url: string;
    expectedSha256?: string;
    expectedPackageName?: string;
    versionCode?: number;
    fileName?: string;
  }): Promise<DownloadUpdateResult>;
  installUpdate(options: { filePath: string }): Promise<InstallUpdateResult>;
  addListener(
    eventName: 'downloadProgress',
    listenerFunc: (data: DownloadProgressPayload) => void
  ): Promise<PluginListenerHandle>;
}

const AppUpdaterNative = registerPlugin<AppUpdaterNativePlugin>('AppUpdater');

export const CHECK_UPDATE_EVENT = 'bfh:check-app-update';

export const TARGET_METADATA: Record<
  AndroidAppTarget,
  {
    target: AndroidAppTarget;
    packageName: string;
    appName: string;
    apkFilePrefix: string;
    workflowFile: string;
  }
> = {
  customer: {
    target: 'customer',
    packageName: 'com.buhkarihouse.delivery',
    appName: 'Bailen Food Hub',
    apkFilePrefix: 'bailen-food-hub',
    workflowFile: 'build-android-apk.yml',
  },
  rider: {
    target: 'rider',
    packageName: 'com.buhkarihouse.rider',
    appName: 'Bailen Food Hub Rider',
    apkFilePrefix: 'bailen-rider',
    workflowFile: 'build-rider-apk.yml',
  },
  admin: {
    target: 'admin',
    packageName: 'com.buhkarihouse.admin',
    appName: 'Bailen Food Hub Admin',
    apkFilePrefix: 'bailen-admin',
    workflowFile: 'build-admin-apk.yml',
  },
};

export function isNativeAndroidPlatform(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export function resolveTargetFromPackageName(packageName?: string | null): AndroidAppTarget {
  const normalized = String(packageName || '').trim().toLowerCase();
  if (normalized === 'com.buhkarihouse.rider') return 'rider';
  if (normalized === 'com.buhkarihouse.admin') return 'admin';
  if (normalized === 'com.buhkarihouse.delivery') return 'customer';

  const compileTarget =
    typeof __BFH_APP_TARGET__ === 'string'
      ? __BFH_APP_TARGET__.trim().toLowerCase()
      : String(import.meta.env.VITE_DEFAULT_PORTAL || 'customer').trim().toLowerCase();
  if (compileTarget === 'rider') return 'rider';
  if (compileTarget === 'admin') return 'admin';
  return 'customer';
}

export function getCompileTimeVersionInfo(): {
  target: AndroidAppTarget;
  versionCode: number;
  versionName: string;
} {
  const target = resolveTargetFromPackageName(undefined);
  const versionCode =
    typeof __BFH_VERSION_CODE__ === 'number' && Number.isFinite(__BFH_VERSION_CODE__)
      ? __BFH_VERSION_CODE__
      : 1;
  const versionName =
    typeof __BFH_VERSION_NAME__ === 'string' && __BFH_VERSION_NAME__.trim()
      ? __BFH_VERSION_NAME__.trim()
      : '1.0.0';
  return { target, versionCode, versionName };
}

export async function getInstalledAndroidAppInfo(): Promise<InstalledAndroidAppInfo> {
  const fallback = getCompileTimeVersionInfo();
  const fallbackMeta = TARGET_METADATA[fallback.target];

  if (!isNativeAndroidPlatform()) {
    return {
      packageName: fallbackMeta.packageName,
      versionCode: fallback.versionCode,
      versionName: fallback.versionName,
      signingCertSha256: '',
      canRequestPackageInstalls: true,
      sdkInt: 0,
      isNativeAndroid: false,
      target: fallback.target,
    };
  }

  try {
    const info = await AppUpdaterNative.getInstalledAppInfo();
    const target = resolveTargetFromPackageName(info.packageName);
    return {
      packageName: info.packageName || fallbackMeta.packageName,
      versionCode: Number(info.versionCode) || fallback.versionCode,
      versionName: info.versionName || fallback.versionName,
      signingCertSha256: info.signingCertSha256 || '',
      canRequestPackageInstalls: Boolean(info.canRequestPackageInstalls),
      sdkInt: Number(info.sdkInt) || 0,
      isNativeAndroid: true,
      target,
    };
  } catch {
    return {
      packageName: fallbackMeta.packageName,
      versionCode: fallback.versionCode,
      versionName: fallback.versionName,
      signingCertSha256: '',
      canRequestPackageInstalls: false,
      sdkInt: 0,
      isNativeAndroid: true,
      target: fallback.target,
    };
  }
}

export async function canRequestUnknownSourcesInstall(): Promise<boolean> {
  if (!isNativeAndroidPlatform()) return true;
  try {
    const res = await AppUpdaterNative.canRequestPackageInstalls();
    return Boolean(res.granted);
  } catch {
    return false;
  }
}

export async function openUnknownSourcesInstallSettings(): Promise<boolean> {
  if (!isNativeAndroidPlatform()) return false;
  const res = await AppUpdaterNative.openUnknownSourcesSettings();
  return Boolean(res.opened);
}

export async function downloadAndroidUpdate(
  options: {
    url: string;
    expectedSha256?: string;
    expectedPackageName?: string;
    versionCode?: number;
    fileName?: string;
  },
  onProgress?: (progress: DownloadProgressPayload) => void
): Promise<DownloadUpdateResult> {
  let listener: PluginListenerHandle | null = null;
  if (onProgress) {
    listener = await AppUpdaterNative.addListener('downloadProgress', onProgress);
  }
  try {
    return await AppUpdaterNative.downloadUpdate(options);
  } finally {
    if (listener) {
      await listener.remove().catch(() => {});
    }
  }
}

export async function cancelAndroidUpdateDownload(): Promise<void> {
  if (!isNativeAndroidPlatform()) return;
  await AppUpdaterNative.cancelDownload().catch(() => {});
}

export async function installDownloadedAndroidApk(filePath: string): Promise<InstallUpdateResult> {
  return await AppUpdaterNative.installUpdate({ filePath });
}

export async function cleanupCachedAndroidUpdates(): Promise<number> {
  if (!isNativeAndroidPlatform()) return 0;
  try {
    const res = await AppUpdaterNative.cleanupOldUpdates();
    return Number(res.deletedCount) || 0;
  } catch {
    return 0;
  }
}

export function normalizeAppReleaseDoc(
  target: AndroidAppTarget,
  raw?: Partial<AppReleaseInfo> | null
): AppReleaseInfo {
  const meta = TARGET_METADATA[target];
  const latestVersionCode = Math.max(1, Number(raw?.latestVersionCode || 1));
  const minSupportedVersionCode = Math.max(
    1,
    Math.min(latestVersionCode, Number(raw?.minSupportedVersionCode || 1))
  );
  return {
    target,
    packageName: meta.packageName,
    appName: String(raw?.appName || meta.appName).trim() || meta.appName,
    latestVersionCode,
    latestVersionName: String(raw?.latestVersionName || `1.0.${latestVersionCode}`).trim(),
    minSupportedVersionCode,
    forceUpdate: Boolean(raw?.forceUpdate),
    apkUrl: String(raw?.apkUrl || '').trim(),
    apkFileName: String(raw?.apkFileName || '').trim(),
    apkSizeBytes: Math.max(0, Math.round(Number(raw?.apkSizeBytes || 0))),
    apkSha256: String(raw?.apkSha256 || '').trim().toLowerCase(),
    signingCertSha256: String(raw?.signingCertSha256 || '').trim().toLowerCase(),
    releaseNotes: String(raw?.releaseNotes || '').trim(),
    githubRepo: String(raw?.githubRepo || '').trim(),
    githubReleaseTag: String(raw?.githubReleaseTag || '').trim(),
    autoCheckEnabled: raw?.autoCheckEnabled !== false,
    updatedByAdminUid: String(raw?.updatedByAdminUid || '').trim(),
    publishedAtMs: Math.max(0, Math.round(Number(raw?.publishedAtMs || 0))),
    createdAt: raw?.createdAt ?? null,
    updatedAt: raw?.updatedAt ?? null,
  };
}

export function subscribeToAppRelease(
  target: AndroidAppTarget,
  onChange: (release: AppReleaseInfo | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const docRef = doc(db, 'appReleases', target);
  return onSnapshot(
    docRef,
    (snap) => {
      if (!snap.exists()) {
        onChange(null);
        return;
      }
      onChange(normalizeAppReleaseDoc(target, snap.data() as Partial<AppReleaseInfo>));
    },
    (err) => {
      onError?.(err);
    }
  );
}

export function subscribeToAllAppReleases(
  onChange: (releases: Record<AndroidAppTarget, AppReleaseInfo | null>) => void
): Unsubscribe {
  const state: Record<AndroidAppTarget, AppReleaseInfo | null> = {
    customer: null,
    rider: null,
    admin: null,
  };
  const targets: AndroidAppTarget[] = ['customer', 'rider', 'admin'];
  const unsubs = targets.map((target) =>
    subscribeToAppRelease(
      target,
      (release) => {
        state[target] = release;
        onChange({ ...state });
      },
      () => {
        // Ignore transient permission/offline listener noise
      }
    )
  );
  return () => {
    for (const unsub of unsubs) {
      unsub();
    }
  };
}

export async function fetchAppRelease(target: AndroidAppTarget): Promise<AppReleaseInfo | null> {
  const snap = await getDoc(doc(db, 'appReleases', target));
  if (!snap.exists()) return null;
  return normalizeAppReleaseDoc(target, snap.data() as Partial<AppReleaseInfo>);
}

export interface PublishAppReleaseInput {
  target: AndroidAppTarget;
  latestVersionCode: number;
  latestVersionName: string;
  minSupportedVersionCode: number;
  forceUpdate: boolean;
  apkUrl: string;
  apkFileName: string;
  apkSizeBytes: number;
  apkSha256: string;
  signingCertSha256: string;
  releaseNotes: string;
  githubRepo: string;
  githubReleaseTag: string;
  autoCheckEnabled: boolean;
  adminUid: string;
}

export async function publishAppRelease(input: PublishAppReleaseInput): Promise<AppReleaseInfo> {
  const meta = TARGET_METADATA[input.target];
  const latestVersionCode = Math.max(1, Math.round(Number(input.latestVersionCode || 1)));
  const minSupportedVersionCode = Math.max(
    1,
    Math.min(latestVersionCode, Math.round(Number(input.minSupportedVersionCode || 1)))
  );
  const apkUrl = input.apkUrl.trim();
  if (apkUrl && !apkUrl.startsWith('https://')) {
    throw new Error('APK download URL must start with https://');
  }

  const docRef = doc(db, 'appReleases', input.target);
  const existingSnap = await getDoc(docRef);
  const existingCreatedAt = existingSnap.exists() ? existingSnap.data()?.createdAt : null;

  const nowMs = Date.now();
  const payload = {
    target: input.target,
    packageName: meta.packageName,
    appName: meta.appName,
    latestVersionCode,
    latestVersionName: input.latestVersionName.trim() || `1.0.${latestVersionCode}`,
    minSupportedVersionCode,
    forceUpdate: Boolean(input.forceUpdate),
    apkUrl,
    apkFileName: input.apkFileName.trim().slice(0, 160),
    apkSizeBytes: Math.max(0, Math.round(Number(input.apkSizeBytes || 0))),
    apkSha256: input.apkSha256.trim().toLowerCase().replace(/[^0-9a-f]/g, '').slice(0, 128),
    signingCertSha256: input.signingCertSha256.trim().toLowerCase().slice(0, 128),
    releaseNotes: input.releaseNotes.trim().slice(0, 1500),
    githubRepo: sanitizeGithubRepo(input.githubRepo),
    githubReleaseTag: input.githubReleaseTag.trim().slice(0, 80),
    autoCheckEnabled: Boolean(input.autoCheckEnabled),
    updatedByAdminUid: input.adminUid,
    publishedAtMs: nowMs,
    createdAt: existingCreatedAt || serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  await setDoc(docRef, payload);
  return normalizeAppReleaseDoc(input.target, {
    ...payload,
    createdAt: nowMs,
    updatedAt: nowMs,
  });
}

export async function computeFileSha256Hex(file: File): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    return '';
  }
  const buffer = await file.arrayBuffer();
  const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
  const bytes = new Uint8Array(hashBuffer);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function uploadApkToStorage(
  target: AndroidAppTarget,
  file: File,
  onProgress?: (percent: number) => void
): Promise<{
  downloadUrl: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
}> {
  if (!file.name.toLowerCase().endsWith('.apk')) {
    throw new Error('Please select a valid Android .apk file.');
  }
  if (file.size <= 0 || file.size > 150 * 1024 * 1024) {
    throw new Error('APK file size must be between 1 byte and 150 MB.');
  }

  const sha256 = await computeFileSha256Hex(file);
  const cleanName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-120);
  const finalName = `${Date.now()}_${cleanName.endsWith('.apk') ? cleanName : `${cleanName}.apk`}`;
  const storageRef = ref(storage, `apk_releases/${target}/${finalName}`);

  const task = uploadBytesResumable(storageRef, file, {
    contentType: 'application/vnd.android.package-archive',
  });

  await new Promise<void>((resolve, reject) => {
    task.on(
      'state_changed',
      (snapshot) => {
        if (snapshot.totalBytes > 0) {
          const pct = Math.min(99, Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100));
          onProgress?.(pct);
        }
      },
      (err) => reject(err),
      () => resolve()
    );
  });

  const downloadUrl = await getDownloadURL(task.snapshot.ref);
  onProgress?.(100);
  return {
    downloadUrl,
    fileName: finalName,
    sizeBytes: file.size,
    sha256,
  };
}

export function sanitizeGithubRepo(raw: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]}/${parts[1]}`.slice(0, 160);
  }
  return cleaned.slice(0, 160);
}

export interface GithubReleaseAssetMatch {
  tagName: string;
  versionCode: number;
  versionName: string;
  apkUrl: string;
  apkFileName: string;
  apkSizeBytes: number;
  apkSha256: string;
  releaseNotes: string;
  publishedAtMs: number;
}

interface GithubReleaseApiAsset {
  name?: string;
  browser_download_url?: string;
  size?: number;
  digest?: string | null;
}

interface GithubReleaseApiItem {
  tag_name?: string;
  draft?: boolean;
  prerelease?: boolean;
  body?: string;
  published_at?: string;
  assets?: GithubReleaseApiAsset[];
}

export async function fetchLatestGithubReleaseForTarget(
  repoInput: string,
  target: AndroidAppTarget
): Promise<GithubReleaseAssetMatch | null> {
  const repo = sanitizeGithubRepo(repoInput);
  if (!repo || !repo.includes('/')) return null;

  const prefix = TARGET_METADATA[target].apkFilePrefix;
  const response = await fetch(
    `https://api.github.com/repos/${repo}/releases?per_page=10`,
    {
      headers: {
        Accept: 'application/vnd.github+json',
      },
      cache: 'no-store',
    }
  );
  if (!response.ok) {
    if (response.status === 404) {
      throw new Error(`GitHub repository "${repo}" or its releases could not be found.`);
    }
    throw new Error(`GitHub Releases check returned HTTP ${response.status}.`);
  }

  const releases = (await response.json()) as GithubReleaseApiItem[];
  if (!Array.isArray(releases)) return null;

  for (const rel of releases) {
    if (!rel || rel.draft || !Array.isArray(rel.assets)) continue;
    const matchedAsset =
      rel.assets.find((a) => {
        const name = String(a.name || '').toLowerCase();
        return name.endsWith('.apk') && name.startsWith(prefix);
      }) ||
      (target === 'customer'
        ? rel.assets.find((a) => String(a.name || '').toLowerCase().endsWith('.apk'))
        : undefined);

    if (!matchedAsset || !matchedAsset.browser_download_url) continue;

    const assetName = String(matchedAsset.name || '');
    const versionFromFile = assetName.match(/v(\d+)\.(\d+)\.(\d+)/i);
    const versionFromTag = String(rel.tag_name || '').match(/v?(\d+)\.(\d+)\.(\d+)/i);
    const codeMatch = versionFromFile || versionFromTag;
    const versionCode = codeMatch ? Math.max(1, Number.parseInt(codeMatch[3], 10)) : 1;
    const versionName = codeMatch
      ? `${codeMatch[1]}.${codeMatch[2]}.${codeMatch[3]}`
      : String(rel.tag_name || `1.0.${versionCode}`).replace(/^v/i, '');

    const rawDigest = String(matchedAsset.digest || '').trim();
    const apkSha256 = rawDigest.toLowerCase().startsWith('sha256:')
      ? rawDigest.slice(7).trim().toLowerCase()
      : '';

    return {
      tagName: String(rel.tag_name || `v${versionName}`),
      versionCode,
      versionName,
      apkUrl: String(matchedAsset.browser_download_url),
      apkFileName: assetName,
      apkSizeBytes: Math.max(0, Math.round(Number(matchedAsset.size || 0))),
      apkSha256,
      releaseNotes: String(rel.body || '').trim().slice(0, 1500),
      publishedAtMs: rel.published_at ? Date.parse(rel.published_at) || Date.now() : Date.now(),
    };
  }

  return null;
}

export function isUpdateMandatory(
  installedVersionCode: number,
  release: AppReleaseInfo
): boolean {
  if (installedVersionCode < release.minSupportedVersionCode) {
    return true;
  }
  return Boolean(release.forceUpdate);
}

export function isUpdateAvailable(
  installedVersionCode: number,
  release: AppReleaseInfo | null
): release is AppReleaseInfo {
  if (!release || !release.autoCheckEnabled || !release.apkUrl) {
    return false;
  }
  return release.latestVersionCode > installedVersionCode;
}

const DISMISSED_KEY_PREFIX = 'bfh_dismissed_apk_version_';

export function getDismissedUpdateVersion(target: AndroidAppTarget): number {
  try {
    const raw = window.localStorage.getItem(`${DISMISSED_KEY_PREFIX}${target}`);
    const num = Number.parseInt(raw || '0', 10);
    return Number.isFinite(num) ? num : 0;
  } catch {
    return 0;
  }
}

export function setDismissedUpdateVersion(target: AndroidAppTarget, versionCode: number): void {
  try {
    window.localStorage.setItem(`${DISMISSED_KEY_PREFIX}${target}`, String(versionCode));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearDismissedUpdateVersion(target: AndroidAppTarget): void {
  try {
    window.localStorage.removeItem(`${DISMISSED_KEY_PREFIX}${target}`);
  } catch {
    // Ignore
  }
}

export function formatApkBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return 'APK Package';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  const kb = Math.max(1, Math.round(bytes / 1024));
  return `${kb} KB`;
}

export function formatAndroidUpdaterError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err || 'Update failed.');
  if (msg.includes('DOWNLOAD_CANCELLED')) {
    return 'Update download was cancelled.';
  }
  if (msg.includes('SIGNATURE_MISMATCH')) {
    return 'This APK update was signed with a different certificate key than your installed app. Please ask the administrator to publish an APK signed with the matching release/debug keystore so your data and login stay intact.';
  }
  if (msg.includes('CHECKSUM_MISMATCH')) {
    return 'The downloaded update file failed SHA-256 verification. Please check your internet connection and tap Try Again.';
  }
  if (msg.includes('PACKAGE_MISMATCH')) {
    return 'The downloaded APK does not match this app package. Please contact support.';
  }
  if (msg.includes('DOWNGRADE_BLOCKED')) {
    return 'You already have this version or a newer version installed.';
  }
  return msg;
}

export function triggerManualAppUpdateCheck(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(CHECK_UPDATE_EVENT));
  }
}

export function listenToAppForegroundResume(onResume: () => void): () => void {
  let capListener: PluginListenerHandle | null = null;
  let removed = false;

  if (isNativeAndroidPlatform()) {
    void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive && !removed) {
        onResume();
      }
    }).then((handle) => {
      if (removed) {
        void handle.remove();
      } else {
        capListener = handle;
      }
    });
  }

  const handleVisibility = () => {
    if (!document.hidden) {
      onResume();
    }
  };
  document.addEventListener('visibilitychange', handleVisibility);

  return () => {
    removed = true;
    if (capListener) {
      void capListener.remove().catch(() => {});
    }
    document.removeEventListener('visibilitychange', handleVisibility);
  };
}
