import { useEffect, useRef } from 'react';
import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';

/**
 * Integrates native Android hardware back button (via @capacitor/app) and
 * mobile browser History popstate so stepping back closes active modals/drawers
 * or returns to the previous view instead of abruptly exiting the app.
 */
export function useAndroidBack(onBack: () => boolean) {
  const handlerRef = useRef(onBack);
  handlerRef.current = onBack;

  useEffect(() => {
    let cleanupCap: (() => void) | undefined;

    if (Capacitor.isNativePlatform()) {
      const listenerPromise = CapApp.addListener('backButton', ({ canGoBack }) => {
        const handled = handlerRef.current();
        if (!handled) {
          if (canGoBack) {
            window.history.back();
          } else {
            CapApp.minimizeApp().catch(() => {
              CapApp.exitApp();
            });
          }
        }
      });

      cleanupCap = () => {
        listenerPromise.then((handle) => handle.remove()).catch(() => {});
      };
    }

    const onPopState = () => {
      handlerRef.current();
    };
    window.addEventListener('popstate', onPopState);

    return () => {
      window.removeEventListener('popstate', onPopState);
      if (cleanupCap) cleanupCap();
    };
  }, []);
}

export function pushAndroidHistoryState(tag: string) {
  try {
    window.history.pushState({ view: tag, t: Date.now() }, '');
  } catch {
    // Ignore history push restrictions in sandboxed iframes
  }
}
