import type { CapacitorConfig } from '@capacitor/cli';

const env =
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};

const target = (env.CAPACITOR_APP_TARGET || 'customer').trim().toLowerCase();
const isRiderTarget = target === 'rider';
const isAdminTarget = target === 'admin';

// Default to bundling `dist/` inside the APK (`https://localhost`) so the app
// opens 100% natively inside the Android WebView and NEVER redirects to Chrome
// or an AI Studio preview cookie-check page. Only use `server.url` if the user
// explicitly supplies their own public non-preview custom domain.
const rawServerUrl = (env.CAPACITOR_SERVER_URL || '').trim().replace(/\/+$/, '');
const isAiStudioPreviewHost =
  rawServerUrl.includes('ais-pre-') || rawServerUrl.includes('ais-dev-');

let resolvedServerUrl: string | undefined;
let allowedHost: string | undefined;

if (rawServerUrl && !isAiStudioPreviewHost) {
  try {
    const parsed = new URL(rawServerUrl);
    allowedHost = parsed.hostname;
    resolvedServerUrl = isRiderTarget
      ? `${rawServerUrl}/rider`
      : isAdminTarget
      ? `${rawServerUrl}/admin`
      : rawServerUrl;
  } catch {
    resolvedServerUrl = undefined;
  }
}

const config: CapacitorConfig = {
  appId: isRiderTarget
    ? 'com.buhkarihouse.rider'
    : isAdminTarget
    ? 'com.buhkarihouse.admin'
    : 'com.buhkarihouse.delivery',
  appName: isRiderTarget
    ? 'Bailen Food Hub Rider'
    : isAdminTarget
    ? 'Bailen Food Hub Admin'
    : 'Bailen Food Hub',
  webDir: 'dist',
  android: {
    allowMixedContent: false,
    backgroundColor: isRiderTarget ? '#070709' : isAdminTarget ? '#060608' : '#141416',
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
      : {
          allowNavigation: ['localhost', '*.firebaseapp.com', '*.googleapis.com'],
        }),
  },
  plugins: {
    ...(isRiderTarget || isAdminTarget
      ? {
          SystemBars: {
            insetsHandling: 'disable',
            style: 'DARK',
            hidden: false,
          },
        }
      : {}),
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert'],
    },
    LocalNotifications: {
      smallIcon: 'ic_launcher',
      iconColor: '#991B1B',
    },
    SocialLogin: {
      providers: {
        google: true,
        facebook: false,
        apple: false,
        twitter: false,
      },
    },
  },
};

export default config;
