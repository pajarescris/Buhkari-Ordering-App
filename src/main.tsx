import { createRoot } from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import { initGlobalClickFeedback } from './lib/clickFeedback';

// Detect Google Maps Platform quota exhaustion for graceful banner recovery
(window as unknown as { gm_authFailure?: () => void }).gm_authFailure = () => {
  window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
};
const originalConsoleError = console.error;
console.error = (...args: unknown[]) => {
  if (
    args.some(
      (a) =>
        typeof a === 'string' &&
        (a.includes('OverQuotaMapError') || a.includes('QuotaExceededError'))
    )
  ) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
  originalConsoleError.apply(console, args);
};

if (Capacitor.isNativePlatform()) {
  // Native Capacitor APKs bundle assets directly inside the APK; never cache them behind a
  // PWA Service Worker, and clean up any Service Worker left over from an earlier APK install.
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    navigator.serviceWorker
      .getRegistrations()
      .then((registrations) => {
        for (const reg of registrations) {
          void reg.unregister();
        }
      })
      .catch(() => undefined);
  }
  if (typeof window !== 'undefined' && 'caches' in window) {
    window.caches
      .keys()
      .then((keys) => {
        for (const key of keys) {
          if (key.includes('workbox') || key.includes('buhkari') || key.includes('bfh-')) {
            void window.caches.delete(key);
          }
        }
      })
      .catch(() => undefined);
  }
} else {
  // Register installable PWA service worker on web browsers (non-blocking in preview/iframes)
  try {
    let reloadingForSwUpdate = false;
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const hadController = Boolean(navigator.serviceWorker.controller);
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController || reloadingForSwUpdate) return;
        reloadingForSwUpdate = true;
        window.location.reload();
      });
    }

    registerSW({
      immediate: true,
      onRegisteredSW(_swUrl, registration) {
        if (registration) {
          const checkUpdate = () => {
            void registration.update().catch(() => undefined);
          };
          checkUpdate();
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
              checkUpdate();
            }
          });
          window.setInterval(checkUpdate, 15 * 60 * 1000);
        }
      },
      onRegisterError(error) {
        console.warn('PWA service worker registration note:', error);
      },
    });
  } catch (err) {
    console.warn('PWA registration skipped:', err);
  }
}

initGlobalClickFeedback();

createRoot(document.getElementById('root')!).render(<App />);
