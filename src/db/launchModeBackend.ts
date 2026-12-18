import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { ApiBusinessError } from './repository.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export type BackendLaunchMode = 'pre_launch' | 'official_launch';

interface FirebaseAppletConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId?: string;
}

interface FirestoreRestLaunchDoc {
  fields?: {
    mode?: { stringValue?: string };
  };
}

let cachedConfig: FirebaseAppletConfig | null = null;

function loadFirebaseAppletConfig(): FirebaseAppletConfig | null {
  if (cachedConfig) return cachedConfig;
  const configPath = path.resolve(__dirname, '../../firebase-applet-config.json');
  if (!fs.existsSync(configPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as FirebaseAppletConfig;
    if (!parsed?.projectId || !parsed?.apiKey) return null;
    cachedConfig = parsed;
    return cachedConfig;
  } catch {
    return null;
  }
}

/**
 * Reads `/platformSettings/launch` directly from Firestore REST API.
 * Fail-closed: if missing, unreadable, or any value other than `'official_launch'`,
 * returns `'pre_launch'` so Pre-Launch restrictions cannot be bypassed.
 */
export async function getPlatformLaunchModeBackend(): Promise<BackendLaunchMode> {
  const config = loadFirebaseAppletConfig();
  if (!config) return 'pre_launch';

  const databaseId = config.firestoreDatabaseId || '(default)';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    config.projectId
  )}/databases/${encodeURIComponent(
    databaseId
  )}/documents/platformSettings/launch?key=${encodeURIComponent(config.apiKey)}`;

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return 'pre_launch';
    const doc = (await res.json()) as FirestoreRestLaunchDoc;
    const mode = doc?.fields?.mode?.stringValue;
    return mode === 'official_launch' ? 'official_launch' : 'pre_launch';
  } catch (err) {
    console.warn('Backend launch mode check failed closed to pre_launch:', err);
    return 'pre_launch';
  }
}

export async function assertOfficialLaunchModeBackend(actionLabel?: string): Promise<void> {
  const mode = await getPlatformLaunchModeBackend();
  if (mode === 'official_launch') return;
  const label = actionLabel?.trim() || 'Ordering, payments, withdrawals, and deliveries';
  throw new ApiBusinessError(
    403,
    `Coming Soon – Official Launch in January 2027. ${label} are disabled while Bailen Food Hub is in Pre-Launch Mode.`
  );
}
