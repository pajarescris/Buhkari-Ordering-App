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

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: unknown;
    requireAuth?: boolean;
  } = {}
): Promise<T> {
  const { method = 'GET', body, requireAuth = false } = options;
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

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await fetch(path, {
        method,
        headers,
        cache: 'no-store',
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
      lastError = err;
      const transient = isTransientNetworkError(err);
      if (transient && attempt < maxAttempts) {
        await waitMs(600 * attempt);
        continue;
      }
      if (transient) {
        throw new TransientNetworkError(
          'Connection interrupted while reaching the server. Please check your internet connection.'
        );
      }
      throw err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new TransientNetworkError('Connection interrupted while reaching the server.');
}
