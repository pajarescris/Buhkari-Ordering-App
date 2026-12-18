import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from './firebase';
import type { PlatformLaunchMode, PlatformLaunchSettings } from '../types';

export const LAUNCH_SETTINGS_COLLECTION = 'platformSettings';
export const LAUNCH_SETTINGS_DOC_ID = 'launch';

export const DEFAULT_PRELAUNCH_TITLE = 'Coming Soon – Official Launch in January 2027';
export const DEFAULT_PRELAUNCH_SUBTITLE =
  'Bailen partner stores and delivery riders are now onboarding. Customers can browse local stores and menus ahead of our January 2027 opening.';
export const DEFAULT_TARGET_LAUNCH_LABEL = 'January 2027';

export const DEFAULT_LAUNCH_SETTINGS: PlatformLaunchSettings = {
  settingId: 'launch',
  mode: 'pre_launch',
  announcementTitle: DEFAULT_PRELAUNCH_TITLE,
  announcementSubtitle: DEFAULT_PRELAUNCH_SUBTITLE,
  targetLaunchLabel: DEFAULT_TARGET_LAUNCH_LABEL,
  updatedByAdminUid: '',
  updatedByEmail: '',
  updatedAt: null,
  updatedAtMs: 0,
};

function sanitizeText(value: unknown, maxLen: number, fallback = ''): string {
  const cleaned = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
  return cleaned || fallback;
}

export function normalizeLaunchMode(rawMode: unknown): PlatformLaunchMode {
  return rawMode === 'official_launch' ? 'official_launch' : 'pre_launch';
}

export function normalizeLaunchSettings(
  raw: Record<string, unknown> | undefined | null
): PlatformLaunchSettings {
  if (!raw || typeof raw !== 'object') {
    return DEFAULT_LAUNCH_SETTINGS;
  }
  const mode = normalizeLaunchMode(raw.mode);
  return {
    settingId: 'launch',
    mode,
    announcementTitle: sanitizeText(raw.announcementTitle, 140, DEFAULT_PRELAUNCH_TITLE),
    announcementSubtitle: sanitizeText(raw.announcementSubtitle, 320, DEFAULT_PRELAUNCH_SUBTITLE),
    targetLaunchLabel: sanitizeText(raw.targetLaunchLabel, 60, DEFAULT_TARGET_LAUNCH_LABEL),
    updatedByAdminUid: sanitizeText(raw.updatedByAdminUid, 128),
    updatedByEmail: sanitizeText(raw.updatedByEmail, 160),
    updatedAt: (raw.updatedAt as PlatformLaunchSettings['updatedAt']) ?? null,
    updatedAtMs: Number.isFinite(Number(raw.updatedAtMs)) ? Number(raw.updatedAtMs) : 0,
  };
}

export function subscribeToLaunchSettings(
  onChange: (settings: PlatformLaunchSettings) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const ref = doc(db, LAUNCH_SETTINGS_COLLECTION, LAUNCH_SETTINGS_DOC_ID);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onChange(DEFAULT_LAUNCH_SETTINGS);
        return;
      }
      onChange(normalizeLaunchSettings(snap.data() as Record<string, unknown>));
    },
    (err) => {
      console.warn('Platform launch settings subscription fallback to Pre-Launch:', err);
      onChange(DEFAULT_LAUNCH_SETTINGS);
      onError?.(err);
    }
  );
}

export async function fetchLaunchSettingsOnce(): Promise<PlatformLaunchSettings> {
  try {
    const ref = doc(db, LAUNCH_SETTINGS_COLLECTION, LAUNCH_SETTINGS_DOC_ID);
    const snap = await getDoc(ref);
    if (!snap.exists()) return DEFAULT_LAUNCH_SETTINGS;
    return normalizeLaunchSettings(snap.data() as Record<string, unknown>);
  } catch (err) {
    console.warn('Could not fetch launch settings; failing closed to pre_launch:', err);
    return DEFAULT_LAUNCH_SETTINGS;
  }
}

export async function isOfficialLaunchModeClient(): Promise<boolean> {
  const settings = await fetchLaunchSettingsOnce();
  return settings.mode === 'official_launch';
}

export async function assertOfficialLaunchModeClient(actionLabel?: string): Promise<void> {
  const settings = await fetchLaunchSettingsOnce();
  if (settings.mode === 'official_launch') return;
  const label = actionLabel?.trim() || 'Ordering, payments, withdrawals, and deliveries';
  throw new Error(
    `${DEFAULT_PRELAUNCH_TITLE}. ${label} will open once Bailen Food Hub switches to Official Launch Mode.`
  );
}

export async function adminUpdateLaunchMode(params: {
  mode: PlatformLaunchMode;
  adminUid: string;
  adminEmail: string;
  announcementTitle?: string;
  announcementSubtitle?: string;
}): Promise<PlatformLaunchSettings> {
  const mode = normalizeLaunchMode(params.mode);
  const adminUid = sanitizeText(params.adminUid, 128);
  const adminEmail = sanitizeText(params.adminEmail, 160).toLowerCase();
  if (!adminUid) {
    throw new Error('Administrator authentication is required to update launch mode.');
  }

  const ref = doc(db, LAUNCH_SETTINGS_COLLECTION, LAUNCH_SETTINGS_DOC_ID);
  const existing = await getDoc(ref).catch(() => null);
  const existingData = existing?.exists() ? (existing.data() as Record<string, unknown>) : null;
  const nowMs = Date.now();

  const payload = {
    settingId: 'launch' as const,
    mode,
    announcementTitle: sanitizeText(
      params.announcementTitle ?? existingData?.announcementTitle,
      140,
      DEFAULT_PRELAUNCH_TITLE
    ),
    announcementSubtitle: sanitizeText(
      params.announcementSubtitle ?? existingData?.announcementSubtitle,
      320,
      DEFAULT_PRELAUNCH_SUBTITLE
    ),
    targetLaunchLabel: sanitizeText(
      existingData?.targetLaunchLabel,
      60,
      DEFAULT_TARGET_LAUNCH_LABEL
    ),
    updatedByAdminUid: adminUid,
    updatedByEmail: adminEmail,
    updatedAtMs: nowMs,
    createdAt: existingData?.createdAt ?? serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  await setDoc(ref, payload);

  return {
    settingId: 'launch',
    mode: payload.mode,
    announcementTitle: payload.announcementTitle,
    announcementSubtitle: payload.announcementSubtitle,
    targetLaunchLabel: payload.targetLaunchLabel,
    updatedByAdminUid: payload.updatedByAdminUid,
    updatedByEmail: payload.updatedByEmail,
    updatedAt: nowMs,
    updatedAtMs: nowMs,
  };
}
