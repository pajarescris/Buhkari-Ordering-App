import type { CapacitorConfig } from '@capacitor/cli';

const env =
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};

const target = (env.CAPACITOR_APP_TARGET || 'customer').trim().toLowerCase();
const isRiderTarget = target === 'rider';

// When building an Android APK that connects directly to the hosted full-stack
// BUHKARI HOUSE backend (/api/*, Cloud SQL, Firestore, Google Maps), pass
// CAPACITOR_SERVER_URL (e.g. your published Cloud Run / custom domain URL).
const rawServerUrl = (env.CAPACITOR_SERVER_URL || '').trim().replace(/\/+$/, '');
const useOfflineBundle = env.CAPACITOR_OFFLINE_BUNDLE === 'true';

let resolvedServerUrl: string | undefined;
let allowedHost: string | undefined;

if (!useOfflineBundle && rawServerUrl) {
  try {
    const parsed = new URL(rawServerUrl);
    allowedHost = parsed.hostname;
    resolvedServerUrl = isRiderTarget ? `${rawServerUrl}/rider` : rawServerUrl;
  } catch {
    resolvedServerUrl = undefined;
  }
}

const config: CapacitorConfig = {
  appId: isRiderTarget ? 'com.buhkarihouse.rider' : 'com.buhkarihouse.delivery',
  appName: isRiderTarget ? 'BUHKARI Rider' : 'BUHKARI HOUSE',
  webDir: 'dist',
  android: {
    allowMixedContent: false,
    backgroundColor: '#141416',
  },
  server: {
    androidScheme: 'https',
    ...(resolvedServerUrl
      ? {
          url: resolvedServerUrl,
          cleartext: false,
          allowNavigation: [
            ...(allowedHost ? [allowedHost] : []),
            '*.firebaseapp.com',
            '*.googleapis.com',
          ],
        }
      : {}),
  },
};

export default config;
