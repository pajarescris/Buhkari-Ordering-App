import { useCallback, useEffect, useRef, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import { AlertCircle, X } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { CustomerPortal } from './components/CustomerPortal';
import { AdminPortal } from './components/AdminPortal';
import { AdminLoginPage } from './components/AdminLoginPage';
import { RiderPortal } from './components/RiderPortal';
import { SellerDashboard } from './components/SellerDashboard';
import { OfflineStatusBanner } from './components/PWAInstallButton';
import { AppUpdatePrompt } from './components/AppUpdatePrompt';
import { AppSplashScreen, type SplashStage } from './components/AppSplashScreen';
import { apiRequest, isNativeBundledApp, isTransientNetworkError } from './lib/api';
import { autoRegisterPublishedBackendUrlIfAdmin } from './lib/backendConnection';
import { GOOGLE_MAPS_API_KEY } from './lib/maps';
import { isAdminOnlyBuild, isRiderOnlyBuild, useAppRoute } from './lib/router';
import {
  getDefaultCategoryItems,
  subscribeToLiveAdSlides,
  subscribeToLiveCategories,
  subscribeToLiveMenuItems,
} from './lib/catalogSync';
import {
  BAILEN_BARANGAY_ITEMS,
  BAILEN_MUNICIPALITY,
  BAILEN_PROVINCE,
  resolveBailenBarangayId,
} from './lib/bailen';
import {
  subscribeToBailenDeliveryAreas,
  type LiveDeliveryAreasSnapshot,
} from './lib/deliveryAreasSync';
import type { AdSlide, AppPortal, DeliveryArea, MenuCategoryItem, MenuItem } from './types';

function BuhkariHouseShell() {
  const {
    user,
    profile,
    loading: authLoading,
    startupPhase,
    riderProfileLoading,
    sellerLoading,
    isAdmin,
    authError,
    clearAuthError,
    retryStartup,
  } = useAuth();
  const { route, navigate } = useAppRoute();
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [categories, setCategories] = useState<MenuCategoryItem[]>(getDefaultCategoryItems);
  const [deliveryAreas, setDeliveryAreas] = useState<DeliveryArea[]>([]);
  const [adSlides, setAdSlides] = useState<AdSlide[]>([]);
  const [menuLoading, setMenuLoading] = useState(true);
  const [startupTimedOut, setStartupTimedOut] = useState(false);
  const [startupBypassed, setStartupBypassed] = useState(false);
  const [splashExiting, setSplashExiting] = useState(false);
  const [splashDismissed, setSplashDismissed] = useState(false);
  const [startupAttempt, setStartupAttempt] = useState(0);

  useEffect(() => {
    if (!user?.uid || !isAdmin || isNativeBundledApp()) return;
    void autoRegisterPublishedBackendUrlIfAdmin(user.uid);
  }, [user?.uid, isAdmin]);

  const firestoreMenuLiveRef = useRef(false);
  const firestoreAdsLiveRef = useRef(false);
  const backendAreasRef = useRef<DeliveryArea[]>([]);
  const firestoreAreasRef = useRef<LiveDeliveryAreasSnapshot>({
    areas: [],
    canonicalIds: new Set<string>(),
  });

  const mergeDeliveryAreas = useCallback(() => {
    const firestoreById = new Map<string, DeliveryArea>();
    for (const area of firestoreAreasRef.current.areas) {
      const id = resolveBailenBarangayId(
        area.barangayId || area.barangayName || area.barangay || area.id
      );
      if (id) firestoreById.set(id, area);
    }

    const backendById = new Map<string, DeliveryArea>();
    for (const area of backendAreasRef.current) {
      const id = resolveBailenBarangayId(
        area.barangayId || area.barangayName || area.barangay || area.id
      );
      if (id) backendById.set(id, area);
    }

    const merged: DeliveryArea[] = [];
    for (const item of BAILEN_BARANGAY_ITEMS) {
      const hasCanonicalFirestore =
        firestoreAreasRef.current.canonicalIds.has(item.barangayId) &&
        firestoreById.has(item.barangayId);
      const chosen = hasCanonicalFirestore
        ? firestoreById.get(item.barangayId)!
        : backendById.get(item.barangayId) || firestoreById.get(item.barangayId) || null;

      if (chosen) {
        merged.push({
          ...chosen,
          barangayId: item.barangayId,
          barangayName: item.barangayName,
          barangay: item.barangayName,
          municipality: BAILEN_MUNICIPALITY,
          city: BAILEN_MUNICIPALITY,
          province: BAILEN_PROVINCE,
        });
      }
    }

    if (merged.length > 0) {
      setDeliveryAreas(merged);
    }
  }, []);

  const refreshCatalog = useCallback(
    async (silent = false) => {
      if (silent && typeof document !== 'undefined' && document.hidden) return;
      if (isNativeBundledApp()) {
        setMenuLoading(false);
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setMenuLoading(false);
        return;
      }
      try {
        const [menuRes, areasRes, slidesRes] = await Promise.allSettled([
          apiRequest<MenuItem[]>('/api/menu'),
          apiRequest<DeliveryArea[]>('/api/delivery-areas'),
          apiRequest<AdSlide[]>('/api/ads'),
        ]);
        if (
          !firestoreMenuLiveRef.current &&
          menuRes.status === 'fulfilled' &&
          Array.isArray(menuRes.value)
        ) {
          setMenuItems(menuRes.value);
        } else if (menuRes.status === 'rejected' && !isTransientNetworkError(menuRes.reason)) {
          console.warn('Menu refresh skipped:', menuRes.reason);
        }
        if (areasRes.status === 'fulfilled' && Array.isArray(areasRes.value)) {
          backendAreasRef.current = areasRes.value;
          mergeDeliveryAreas();
        } else if (areasRes.status === 'rejected' && !isTransientNetworkError(areasRes.reason)) {
          console.warn('Delivery areas refresh skipped:', areasRes.reason);
        }
        if (
          !firestoreAdsLiveRef.current &&
          slidesRes.status === 'fulfilled' &&
          Array.isArray(slidesRes.value)
        ) {
          setAdSlides(slidesRes.value);
        }
      } finally {
        setMenuLoading(false);
      }
    },
    [mergeDeliveryAreas]
  );

  // Only subscribe to customer storefront catalog when NOT inside the independent Rider Portal
  useEffect(() => {
    if (route.section === 'rider') return;

    const unsubMenu = subscribeToLiveMenuItems((liveItems, hasDocs) => {
      if (hasDocs) {
        firestoreMenuLiveRef.current = true;
        setMenuItems(liveItems);
        setMenuLoading(false);
      } else if (firestoreMenuLiveRef.current) {
        setMenuItems([]);
        setMenuLoading(false);
      }
    });

    const unsubCategories = subscribeToLiveCategories((liveCategories) => {
      setCategories(liveCategories);
    });

    const unsubAdSlides = subscribeToLiveAdSlides(
      (liveSlides, hasDocs) => {
        if (hasDocs) {
          firestoreAdsLiveRef.current = true;
          setAdSlides(liveSlides.filter((s) => s.isActive));
        } else if (firestoreAdsLiveRef.current) {
          setAdSlides([]);
        }
      },
      (err) => {
        console.warn('Customer adSlides live listener error:', err);
      }
    );

    const unsubBailenAreas = subscribeToBailenDeliveryAreas((snapshot) => {
      firestoreAreasRef.current = snapshot;
      mergeDeliveryAreas();
    });

    void refreshCatalog(false);

    const handleReconnect = () => {
      if (!document.hidden && navigator.onLine) {
        void refreshCatalog(true);
      }
    };
    window.addEventListener('online', handleReconnect);
    document.addEventListener('visibilitychange', handleReconnect);

    return () => {
      unsubMenu();
      unsubCategories();
      unsubAdSlides();
      unsubBailenAreas();
      window.removeEventListener('online', handleReconnect);
      document.removeEventListener('visibilitychange', handleReconnect);
    };
  }, [route.section, mergeDeliveryAreas, refreshCatalog]);

  // Sync active PWA manifest, icons, and document title when navigating between Customer, Admin, and Rider Portals
  useEffect(() => {
    const isRiderSection = route.section === 'rider' || isRiderOnlyBuild();
    const isAdminSection = !isRiderSection && (route.section === 'admin' || isAdminOnlyBuild());
    const targetManifest = isRiderSection
      ? '/rider-manifest.webmanifest'
      : isAdminSection
      ? '/admin-manifest.webmanifest'
      : '/manifest.webmanifest';

    document.title = isRiderSection
      ? 'Bailen Food Hub Rider'
      : isAdminSection
      ? 'Bailen Food Hub Admin'
      : route.section === 'seller'
      ? 'Bailen Food Hub Seller Dashboard'
      : 'Bailen Food Hub Delivery';

    let manifestLink = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (!manifestLink) {
      manifestLink = document.createElement('link');
      manifestLink.rel = 'manifest';
      document.head.appendChild(manifestLink);
    }
    if (manifestLink.getAttribute('href') !== targetManifest) {
      manifestLink.setAttribute('href', targetManifest);
    }

    const iconLink = document.querySelector<HTMLLinkElement>('link[rel="icon"][type="image/png"]');
    if (iconLink) {
      iconLink.setAttribute(
        'href',
        isRiderSection
          ? '/rider-icon-192x192.png'
          : isAdminSection
          ? '/admin-icon-192x192.png'
          : '/pwa-192x192.png'
      );
    }

    const appleIconLink = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
    if (appleIconLink) {
      appleIconLink.setAttribute(
        'href',
        isRiderSection
          ? '/rider-apple-touch-icon.png'
          : isAdminSection
          ? '/admin-apple-touch-icon.png'
          : '/apple-touch-icon.png'
      );
    }

    const appleTitle = document.querySelector<HTMLMetaElement>(
      'meta[name="apple-mobile-web-app-title"]'
    );
    if (appleTitle) {
      appleTitle.setAttribute(
        'content',
        isRiderSection ? 'BFH Rider' : isAdminSection ? 'BFH Admin' : 'Bailen Hub'
      );
    }
  }, [route.section]);

  // Protect /admin route: non-admins on web are redirected to Customer storefront;
  // dedicated Admin APK builds stay on the Admin login gate instead.
  useEffect(() => {
    if (authLoading || isAdminOnlyBuild()) return;
    if (route.section === 'admin' && !isAdmin) {
      navigate('/', { replace: true });
    }
  }, [authLoading, route.section, isAdmin, navigate]);

  const handleSwitchPortal = (next: AppPortal) => {
    if (next === 'admin') {
      if (!isAdmin) return;
      navigate('/admin');
    } else if (next === 'rider') {
      navigate('/rider/dashboard');
    } else if (next === 'seller') {
      navigate('/seller');
    } else {
      navigate('/');
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const roleCheckPending =
    Boolean(user) && !authLoading && (riderProfileLoading || sellerLoading);
  const startupFailed =
    !splashDismissed &&
    !startupBypassed &&
    (startupTimedOut || (startupPhase === 'ready' && Boolean(authError) && Boolean(user) && !profile));
  const startupReady = startupBypassed || (!authLoading && !roleCheckPending && !startupFailed);

  // Prevent the splash screen from hanging indefinitely if Firebase or network stalls
  useEffect(() => {
    if (splashDismissed || startupReady || startupFailed) return;
    const timer = window.setTimeout(() => {
      setStartupTimedOut(true);
    }, 12000);
    return () => window.clearTimeout(timer);
  }, [splashDismissed, startupReady, startupFailed, startupAttempt]);

  // Smooth compositor-only fade-out as soon as real startup checks complete (no artificial delay)
  useEffect(() => {
    if (!startupReady || splashDismissed) return;
    setSplashExiting(true);
    const timer = window.setTimeout(() => {
      setSplashDismissed(true);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [startupReady, splashDismissed]);

  const handleRetryStartup = useCallback(() => {
    setStartupTimedOut(false);
    setStartupBypassed(false);
    setStartupAttempt((n) => n + 1);
    void retryStartup();
  }, [retryStartup]);

  const handleContinueFromSplash = useCallback(() => {
    setStartupTimedOut(false);
    setStartupBypassed(true);
    clearAuthError();
  }, [clearAuthError]);

  const splashStage: SplashStage = startupFailed
    ? 'error'
    : startupReady
    ? 'ready'
    : startupPhase === 'initializing'
    ? 'initializing'
    : authLoading
    ? 'connecting'
    : roleCheckPending
    ? 'loading_account'
    : 'ready';

  const splashOverlay = !splashDismissed ? (
    <AppSplashScreen
      stage={splashStage}
      exiting={splashExiting}
      variant={
        route.section === 'rider' || isRiderOnlyBuild()
          ? 'rider'
          : route.section === 'admin' || isAdminOnlyBuild()
          ? 'admin'
          : 'customer'
      }
      errorMessage={
        startupTimedOut
          ? 'The connection is taking longer than expected. Please check your internet connection and try again.'
          : authError
      }
      canContinueAsGuest={!isAdminOnlyBuild()}
      onRetry={handleRetryStartup}
      onContinue={handleContinueFromSplash}
    />
  ) : null;

  if (!startupReady) {
    return splashOverlay;
  }

  // Independent Rider Portal (/rider/login, /rider/dashboard, /rider/orders, /rider/history, /rider/profile, /rider/notifications)
  if (route.section === 'rider') {
    return (
      <>
        {splashOverlay}
        <OfflineStatusBanner />
        <RiderPortal
          route={route.riderRoute || 'dashboard'}
          orderIdParam={route.orderIdParam}
          onNavigate={navigate}
        />
      </>
    );
  }

  return (
    <>
      {splashOverlay}
      <OfflineStatusBanner />

      {authError && (
        <div className="fixed bottom-20 md:bottom-6 left-4 right-4 md:left-auto md:right-6 md:w-96 z-50 bg-[#991B1B] text-white rounded-2xl p-4 shadow-xl flex items-start gap-3">
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
          <p className="text-xs leading-relaxed flex-1">{authError}</p>
          <button
            type="button"
            onClick={clearAuthError}
            aria-label="Dismiss auth error"
            className="p-1 text-white/80 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {route.section === 'admin' && isAdmin ? (
        <AdminPortal
          menuItems={menuItems}
          categories={categories}
          deliveryAreas={deliveryAreas}
          onRefreshCatalog={refreshCatalog}
          onSwitchPortal={handleSwitchPortal}
        />
      ) : isAdminOnlyBuild() ? (
        <AdminLoginPage />
      ) : route.section === 'seller' ? (
        <SellerDashboard onSwitchPortal={handleSwitchPortal} />
      ) : (
        <CustomerPortal
          menuItems={menuItems}
          categories={categories}
          deliveryAreas={deliveryAreas}
          adSlides={adSlides}
          menuLoading={menuLoading}
          onSwitchPortal={handleSwitchPortal}
        />
      )}
    </>
  );
}

export default function App() {
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);

  useEffect(() => {
    const onQuotaExceeded = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  const appTree = (
    <AuthProvider>
      {mapsQuotaExceeded && (
        <div
          role="alert"
          className="sticky top-0 z-50 bg-amber-50 border-b border-amber-300 text-amber-950 px-4 py-3 text-sm flex flex-wrap items-center justify-between gap-2"
        >
          <span>
            <strong>Map quota exceeded.</strong> Your free Google Maps key reached its usage limit.
            Connect a Google Cloud project with billing to continue using Maps.{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-medium"
            >
              Learn how to fix this
            </a>
          </span>
          <button
            type="button"
            onClick={() => setMapsQuotaExceeded(false)}
            aria-label="Dismiss map quota notice"
            className="p-1 text-amber-900/70 hover:text-amber-950"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      <BuhkariHouseShell />
      <AppUpdatePrompt />
    </AuthProvider>
  );

  return (
    <ErrorBoundary>
      {GOOGLE_MAPS_API_KEY ? (
        <APIProvider
          apiKey={GOOGLE_MAPS_API_KEY}
          language="en"
          region="PH"
          libraries={['marker', 'places', 'routes']}
        >
          {appTree}
        </APIProvider>
      ) : (
        appTree
      )}
    </ErrorBoundary>
  );
}
