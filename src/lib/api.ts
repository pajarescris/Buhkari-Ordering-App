import { Capacitor } from '@capacitor/core';
import { auth } from './firebase';

/**
 * Returns true when running inside a standalone bundled Capacitor Android/iOS APK
 * served from `https://localhost` (no local Express `/api/*` server attached).
 */
export function isNativeBundledApp(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (!Capacitor.isNativePlatform()) return false;
    const host = window.location.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1';
  } catch {
    return false;
  }
}

export class TransientNetworkError extends Error {
  constructor(message = 'Unable to reach the server right now. Retrying automatically.') {
    super(message);
    this.name = 'TransientNetworkError';
  }
}

export function isTransientNetworkError(err: unknown): boolean {
  if (err instanceof TransientNetworkError) return true;
  if (err instanceof TypeError) {
    const msg = err.message.toLowerCase();
    return (
      msg.includes('failed to fetch') ||
      msg.includes('networkerror') ||
      msg.includes('load failed') ||
      msg.includes('network request failed')
    );
  }
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    return (
      msg.includes('failed to fetch') ||
      msg.includes('temporarily reloading') ||
      msg.includes('unable to reach the server')
    );
  }
  return false;
}

const DYNAMIC_API_BASE_STORAGE_KEY = 'bfh_dynamic_api_base_url';

export function isValidPublicBackendUrl(rawUrl: string): string {
  const cleaned = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!cleaned) return '';
  if (
    cleaned.includes('ais-pre-') ||
    cleaned.includes('ais-dev-')
  ) {
    return '';
  }
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'https:') return '';
    const host = parsed.hostname.toLowerCase();
    if (
      !host ||
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.endsWith('.local')
    ) {
      return '';
    }
    return parsed.origin;
  } catch {
    return '';
  }
}

export function getCachedDynamicApiBaseUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    const raw = window.localStorage.getItem(DYNAMIC_API_BASE_STORAGE_KEY) || '';
    return isValidPublicBackendUrl(raw);
  } catch {
    return '';
  }
}

export function setCachedDynamicApiBaseUrl(url: string): void {
  if (typeof window === 'undefined') return;
  try {
    const valid = isValidPublicBackendUrl(url);
    if (valid) {
      window.localStorage.setItem(DYNAMIC_API_BASE_STORAGE_KEY, valid);
    } else {
      window.localStorage.removeItem(DYNAMIC_API_BASE_STORAGE_KEY);
    }
  } catch {
    // Non-fatal storage fallback
  }
}

export function getBuildTimeApiBaseUrl(): string {
  const fromVite =
    typeof import.meta !== 'undefined' && import.meta.env
      ? String(import.meta.env.VITE_API_BASE_URL || '').trim()
      : '';
  const fromDefine =
    typeof __BFH_API_BASE_URL__ === 'string' ? __BFH_API_BASE_URL__.trim() : '';
  return isValidPublicBackendUrl(fromVite || fromDefine);
}

export function getConfiguredApiBaseUrl(): string {
  return getBuildTimeApiBaseUrl() || getCachedDynamicApiBaseUrl();
}

export function resolveApiUrl(path: string, baseUrlOverride?: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const base =
    (baseUrlOverride ? isValidPublicBackendUrl(baseUrlOverride) : '') ||
    getConfiguredApiBaseUrl();
  if (base && path.startsWith('/')) {
    return `${base}${path}`;
  }
  return path;
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: unknown;
    requireAuth?: boolean;
    timeoutMs?: number;
    baseUrlOverride?: string;
  } = {}
): Promise<T> {
  const {
    method = 'GET',
    body,
    requireAuth = false,
    timeoutMs: customTimeoutMs,
    baseUrlOverride,
  } = options;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };

  if (requireAuth) {
    const currentUser = auth.currentUser;
    if (!currentUser) {
      throw new Error('Please sign in to continue.');
    }
    // Always retrieve fresh Firebase ID token in memory (never stored in localStorage)
    const token = await currentUser.getIdToken();
    headers.Authorization = `Bearer ${token}`;
  }

  const maxAttempts = method === 'GET' ? 3 : 1;
  let lastError: unknown = null;
  const targetUrl = resolveApiUrl(path, baseUrlOverride);

  const timeoutMs =
    typeof customTimeoutMs === 'number' && customTimeoutMs > 0
      ? customTimeoutMs
      : method === 'GET'
      ? 12_000
      : 15_000;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timeoutId =
      typeof window !== 'undefined'
        ? window.setTimeout(() => controller.abort(), timeoutMs)
        : undefined;
    try {
      const response = await fetch(targetUrl, {
        method,
        headers,
        cache: 'no-store',
        signal: controller.signal,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });

      const contentType = response.headers.get('content-type') || '';
      const isJson = contentType.toLowerCase().includes('application/json');

      if (!response.ok) {
        const isTransientStatus =
          response.status === 502 || response.status === 503 || response.status === 504;
        if (isTransientStatus && attempt < maxAttempts) {
          await waitMs(500 * attempt);
          continue;
        }
        let message = `Request failed with status ${response.status}`;
        if (isJson) {
          const errBody = await response.json().catch(() => null);
          if (errBody && typeof errBody.error === 'string' && errBody.error.trim()) {
            message = errBody.error;
          } else if (errBody && typeof errBody.message === 'string' && errBody.message.trim()) {
            message = errBody.message;
          }
        } else if (isTransientStatus) {
          throw new TransientNetworkError(
            'Server is temporarily restarting. Please wait a moment and try again.'
          );
        }
        throw new Error(message);
      }

      if (!isJson) {
        if (attempt < maxAttempts) {
          await waitMs(500 * attempt);
          continue;
        }
        throw new TransientNetworkError(
          'Server is temporarily reloading. Please wait a moment and try again.'
        );
      }

      try {
        return (await response.json()) as T;
      } catch {
        if (attempt < maxAttempts) {
          await waitMs(500 * attempt);
          continue;
        }
        throw new TransientNetworkError(
          'Received an incomplete response from the server. Please try again.'
        );
      }
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      lastError = isAbort
        ? new TransientNetworkError(
            'Request timed out while reaching the server. Please try again.'
          )
        : err;
      const transient = isAbort || isTransientNetworkError(err);
      if (transient && attempt < maxAttempts) {
        await waitMs(600 * attempt);
        continue;
      }
      if (transient) {
        throw new TransientNetworkError(
          isAbort
            ? 'Request timed out while reaching the server. Please tap Retry.'
            : 'Connection interrupted while reaching the server. Please check your internet connection.'
        );
      }
      throw err;
    } finally {
      if (timeoutId !== undefined && typeof window !== 'undefined') {
        window.clearTimeout(timeoutId);
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new TransientNetworkError('Connection interrupted while reaching the server.');
}
