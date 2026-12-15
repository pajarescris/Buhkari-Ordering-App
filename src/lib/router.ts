import { useCallback, useEffect, useState } from 'react';
import type { RiderRoute } from '../types';

export interface ParsedRoute {
  pathname: string;
  search: string;
  section: 'customer' | 'admin' | 'rider' | 'seller';
  riderRoute: RiderRoute | null;
  orderIdParam: string | null;
}

const VALID_RIDER_ROUTES: RiderRoute[] = [
  'login',
  'dashboard',
  'orders',
  'history',
  'profile',
  'notifications',
];

export function isRiderOnlyBuild(): boolean {
  const defaultPortal = String(
    (typeof import.meta !== 'undefined' && import.meta.env
      ? import.meta.env.VITE_DEFAULT_PORTAL
      : '') || ''
  )
    .trim()
    .toLowerCase();
  return defaultPortal === 'rider';
}

export function isAdminOnlyBuild(): boolean {
  const defaultPortal = String(
    (typeof import.meta !== 'undefined' && import.meta.env
      ? import.meta.env.VITE_DEFAULT_PORTAL
      : '') || ''
  )
    .trim()
    .toLowerCase();
  return defaultPortal === 'admin';
}

export function parseLocation(pathname: string, search: string): ParsedRoute {
  const cleanPath = (pathname || '/').replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(search || '');
  const orderIdParam = params.get('orderId');

  // Dedicated BUHKARI Admin APK stays locked exclusively inside the Admin Panel
  if (isAdminOnlyBuild()) {
    return {
      pathname: '/admin',
      search: search || '',
      section: 'admin',
      riderRoute: null,
      orderIdParam,
    };
  }

  if (cleanPath === '/rider' || cleanPath.startsWith('/rider/')) {
    const sub = cleanPath === '/rider' ? 'dashboard' : cleanPath.slice('/rider/'.length).split('/')[0];
    const riderRoute: RiderRoute = VALID_RIDER_ROUTES.includes(sub as RiderRoute)
      ? (sub as RiderRoute)
      : 'dashboard';
    return {
      pathname: cleanPath,
      search: search || '',
      section: 'rider',
      riderRoute,
      orderIdParam,
    };
  }

  // Dedicated BUHKARI Rider APK stays locked exclusively inside the Riders Panel
  if (isRiderOnlyBuild()) {
    return {
      pathname: '/rider/dashboard',
      search: search || '',
      section: 'rider',
      riderRoute: 'dashboard',
      orderIdParam,
    };
  }

  if (cleanPath === '/admin' || cleanPath.startsWith('/admin/')) {
    return {
      pathname: cleanPath,
      search: search || '',
      section: 'admin',
      riderRoute: null,
      orderIdParam,
    };
  }

  if (cleanPath === '/seller' || cleanPath.startsWith('/seller/')) {
    return {
      pathname: cleanPath,
      search: search || '',
      section: 'seller',
      riderRoute: null,
      orderIdParam,
    };
  }

  return {
    pathname: cleanPath,
    search: search || '',
    section: 'customer',
    riderRoute: null,
    orderIdParam,
  };
}

export function navigateToPath(path: string, options?: { replace?: boolean }) {
  if (typeof window === 'undefined') return;
  const target = path.startsWith('/') ? path : `/${path}`;
  const current = `${window.location.pathname}${window.location.search}`;
  if (current === target) return;
  if (options?.replace) {
    window.history.replaceState({}, '', target);
  } else {
    window.history.pushState({}, '', target);
  }
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function useAppRoute() {
  const [route, setRoute] = useState<ParsedRoute>(() =>
    typeof window !== 'undefined'
      ? parseLocation(window.location.pathname, window.location.search)
      : parseLocation('/', '')
  );

  useEffect(() => {
    const sync = () => {
      setRoute(parseLocation(window.location.pathname, window.location.search));
    };
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);

  const navigate = useCallback((path: string, options?: { replace?: boolean }) => {
    navigateToPath(path, options);
  }, []);

  return { route, navigate };
}
