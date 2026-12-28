import {
  doc,
  getDoc,
  getDocFromServer,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { db } from './firebase';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  getBuildTimeApiBaseUrl,
  getCachedDynamicApiBaseUrl,
  isNativeBundledApp,
  isValidPublicBackendUrl,
  setCachedDynamicApiBaseUrl,
} from './api';

export interface PlatformBackendConfig {
  settingId: 'backend';
  publicApiBaseUrl: string;
  updatedByAdminUid?: string;
  updatedAtMs?: number;
}

let inMemoryResolvedBackendUrl: string | null = null;
let inMemoryLastFetchMs = 0;

export async function readPlatformBackendConfig(): Promise<PlatformBackendConfig | null> {
  const ref = doc(db, 'platformSettings', 'backend');
  try {
    const serverSnap = await getDocFromServer(ref);
    if (!serverSnap.exists()) return null;
    const data = serverSnap.data() as Partial<PlatformBackendConfig>;
    return {
      settingId: 'backend',
      publicApiBaseUrl: isValidPublicBackendUrl(String(data.publicApiBaseUrl || '')),
      updatedByAdminUid:
        typeof data.updatedByAdminUid === 'string' ? data.updatedByAdminUid : undefined,
      updatedAtMs: typeof data.updatedAtMs === 'number' ? data.updatedAtMs : undefined,
    };
  } catch {
    try {
      const cachedSnap = await getDoc(ref);
      if (!cachedSnap.exists()) return null;
      const data = cachedSnap.data() as Partial<PlatformBackendConfig>;
      return {
        settingId: 'backend',
        publicApiBaseUrl: isValidPublicBackendUrl(String(data.publicApiBaseUrl || '')),
        updatedByAdminUid:
          typeof data.updatedByAdminUid === 'string' ? data.updatedByAdminUid : undefined,
        updatedAtMs: typeof data.updatedAtMs === 'number' ? data.updatedAtMs : undefined,
      };
    } catch {
      return null;
    }
  }
}

/**
 * Resolves the public HTTPS Express backend URL for standalone Android APKs:
 * 1. Compile-time VITE_API_BASE_URL / __BFH_API_BASE_URL__
 * 2. Live Firestore `platformSettings/backend.publicApiBaseUrl` (cached in memory + localStorage)
 */
export async function resolveRemoteBackendUrl(options?: {
  forceRefresh?: boolean;
}): Promise<string> {
  const buildTime = getBuildTimeApiBaseUrl();
  if (buildTime) return buildTime;

  const now = Date.now();
  if (
    !options?.forceRefresh &&
    inMemoryResolvedBackendUrl &&
    now - inMemoryLastFetchMs < 60_000
  ) {
    return inMemoryResolvedBackendUrl;
  }

  try {
    const cfg = await readPlatformBackendConfig();
    const resolved = cfg ? isValidPublicBackendUrl(cfg.publicApiBaseUrl) : '';
    inMemoryResolvedBackendUrl = resolved || null;
    inMemoryLastFetchMs = resolved ? now : 0;
    setCachedDynamicApiBaseUrl(resolved);
    return resolved;
  } catch {
    return getCachedDynamicApiBaseUrl();
  }
}

export async function checkRemoteServerAiHealth(baseUrl: string): Promise<{
  reachable: boolean;
  aiConfigured: boolean;
  normalizedUrl: string;
  error?: string;
}> {
  const normalized = isValidPublicBackendUrl(baseUrl);
  if (!normalized) {
    return {
      reachable: false,
      aiConfigured: false,
      normalizedUrl: '',
      error:
        'Please enter a public https:// domain (AI Studio ais-dev / ais-pre preview links and localhost cannot be called by Android APKs).',
    };
  }

  const controller = new AbortController();
  const timeoutId =
    typeof window !== 'undefined'
      ? window.setTimeout(() => controller.abort(), 8_000)
      : undefined;

  try {
    const res = await fetch(`${normalized}/api/ai/health`, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return {
        reachable: false,
        aiConfigured: false,
        normalizedUrl: normalized,
        error: `Server responded with status ${res.status}.`,
      };
    }
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.toLowerCase().includes('application/json')) {
      return {
        reachable: false,
        aiConfigured: false,
        normalizedUrl: normalized,
        error: 'URL did not return JSON from /api/ai/health.',
      };
    }
    const data = (await res.json()) as { ok?: boolean; aiConfigured?: boolean };
    return {
      reachable: Boolean(data?.ok),
      aiConfigured: Boolean(data?.aiConfigured),
      normalizedUrl: normalized,
      error: data?.aiConfigured
        ? undefined
        : 'Server is reachable, but GEMINI_API_KEY is not set on that server.',
    };
  } catch (err) {
    const msg =
      err instanceof Error && err.name === 'AbortError'
        ? 'Timed out checking server health.'
        : err instanceof Error
        ? err.message
        : 'Could not reach server.';
    return {
      reachable: false,
      aiConfigured: false,
      normalizedUrl: normalized,
      error: msg,
    };
  } finally {
    if (timeoutId !== undefined && typeof window !== 'undefined') {
      window.clearTimeout(timeoutId);
    }
  }
}

export async function checkCloudFunctionAiAvailability(): Promise<{
  deployed: boolean;
  statusCode: number;
  endpointUrl: string;
}> {
  const endpointUrl = `https://us-central1-${firebaseConfig.projectId}.cloudfunctions.net/bailenAiAssistant`;
  const controller = new AbortController();
  const timeoutId =
    typeof window !== 'undefined'
      ? window.setTimeout(() => controller.abort(), 7_000)
      : undefined;

  try {
    const res = await fetch(endpointUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: {} }),
      signal: controller.signal,
    });
    return {
      deployed: res.status !== 404,
      statusCode: res.status,
      endpointUrl,
    };
  } catch {
    return {
      deployed: false,
      statusCode: 0,
      endpointUrl,
    };
  } finally {
    if (timeoutId !== undefined && typeof window !== 'undefined') {
      window.clearTimeout(timeoutId);
    }
  }
}

export async function savePublicBackendUrlAdmin(
  adminUid: string,
  rawUrl: string
): Promise<string> {
  const trimmed = String(rawUrl || '').trim();
  const normalized = trimmed ? isValidPublicBackendUrl(trimmed) : '';
  if (trimmed && !normalized) {
    throw new Error(
      'Enter a valid public https:// server URL (cannot use ais-pre-, ais-dev-, or localhost).'
    );
  }

  const ref = doc(db, 'platformSettings', 'backend');
  let existingCreatedAt: unknown = null;
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      existingCreatedAt = existing.data()?.createdAt ?? null;
    }
  } catch {
    // Proceed with create/merge
  }

  await setDoc(
    ref,
    {
      settingId: 'backend',
      publicApiBaseUrl: normalized,
      updatedByAdminUid: adminUid,
      updatedAtMs: Date.now(),
      createdAt: existingCreatedAt || serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  inMemoryResolvedBackendUrl = normalized;
  inMemoryLastFetchMs = Date.now();
  setCachedDynamicApiBaseUrl(normalized);
  return normalized;
}

/**
 * When an authorized Admin opens the live published website (non-preview, non-localhost HTTPS),
 * automatically verify `/api/ai/health` and save its origin to `platformSettings/backend`
 * so already-installed Android APKs start using the live server automatically without rebuilding.
 */
export async function autoRegisterPublishedBackendUrlIfAdmin(
  adminUid: string
): Promise<string | null> {
  if (!adminUid || typeof window === 'undefined' || isNativeBundledApp()) {
    return null;
  }
  const candidateOrigin = isValidPublicBackendUrl(window.location.origin);
  if (!candidateOrigin) return null;

  try {
    const current = await readPlatformBackendConfig();
    if (current?.publicApiBaseUrl === candidateOrigin) {
      return candidateOrigin;
    }
    const health = await checkRemoteServerAiHealth(candidateOrigin);
    if (!health.reachable || !health.aiConfigured) {
      return null;
    }
    return await savePublicBackendUrlAdmin(adminUid, candidateOrigin);
  } catch {
    return null;
  }
}
