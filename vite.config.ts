import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(() => {
  const pkgPath = path.resolve(__dirname, 'package.json');
  const pkg = fs.existsSync(pkgPath)
    ? (JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string })
    : {};
  const parsedVersionCode = Number.parseInt(
    process.env.ANDROID_VERSION_CODE || process.env.GITHUB_RUN_NUMBER || '1',
    10
  );
  const appVersionCode = Number.isFinite(parsedVersionCode) && parsedVersionCode > 0 ? parsedVersionCode : 1;
  const appVersionName =
    (process.env.ANDROID_VERSION_NAME || '').trim() ||
    (process.env.GITHUB_RUN_NUMBER ? `1.0.${appVersionCode}` : pkg.version || '1.0.0');
  const appTarget = (process.env.VITE_DEFAULT_PORTAL || 'customer').trim().toLowerCase();
  const rawApiBaseUrl = (
    process.env.VITE_API_BASE_URL ||
    process.env.CAPACITOR_SERVER_URL ||
    ''
  )
    .trim()
    .replace(/\/+$/, '');
  const isPreviewApiHost =
    rawApiBaseUrl.includes('ais-pre-') || rawApiBaseUrl.includes('ais-dev-');
  const apiBaseUrl = rawApiBaseUrl && !isPreviewApiHost ? rawApiBaseUrl : '';

  const isRiderBuild = appTarget === 'rider';
  const isAdminBuild = appTarget === 'admin';

  return {
    define: {
      __BFH_APP_TARGET__: JSON.stringify(appTarget),
      __BFH_VERSION_CODE__: JSON.stringify(appVersionCode),
      __BFH_VERSION_NAME__: JSON.stringify(appVersionName),
      __BFH_API_BASE_URL__: JSON.stringify(apiBaseUrl),
    },
    plugins: [
      react(),
      tailwindcss(),
      ...(isRiderBuild
        ? [
            {
              name: 'rider-html-branding',
              transformIndexHtml: {
                order: 'pre' as const,
                handler(html: string) {
                  return html
                    .replace('<meta name="theme-color" content="#141416" />', '<meta name="theme-color" content="#070709" />')
                    .replace('<title>Bailen Food Hub Delivery</title>', '<title>Bailen Food Hub Rider</title>')
                    .replace(
                      '<meta name="apple-mobile-web-app-title" content="Bailen Hub" />',
                      '<meta name="apple-mobile-web-app-title" content="BFH Rider" />'
                    )
                    .replace(
                      '<link rel="icon" type="image/png" href="/pwa-192x192.png" />',
                      '<link rel="icon" type="image/png" href="/rider-icon-192x192.png" />'
                    )
                    .replace(
                      '<link rel="apple-touch-icon" href="/apple-touch-icon.png" />',
                      '<link rel="apple-touch-icon" href="/rider-apple-touch-icon.png" />'
                    )
                    .replace(
                      '<meta property="og:title" content="Bailen Food Hub Delivery" />',
                      '<meta property="og:title" content="Bailen Food Hub Rider" />'
                    )
                    .replace(
                      /<div id="root">[\s\S]*?(?=<script type="module")/,
                      `<div id="root">
      <div
        style="position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:max(1.5rem,env(safe-area-inset-top)) max(1.5rem,env(safe-area-inset-right)) max(1.25rem,env(safe-area-inset-bottom)) max(1.5rem,env(safe-area-inset-left));background:radial-gradient(ellipse 90% 68% at 50% 40%,#240B0E 0%,#110B0D 46%,#070709 100%);color:#FAF6EE;text-align:center;font-family:'Plus Jakarta Sans',system-ui,-apple-system,sans-serif;"
      >
        <div
          style="width:clamp(142px,39vw,196px);height:clamp(142px,39vw,196px);border-radius:24%;background:radial-gradient(circle at 50% 42%,#1D1214 0%,#0E0B0C 72%,#070709 100%);padding:2.2%;display:flex;align-items:center;justify-content:center;margin-bottom:24px;box-shadow:0 0 0 1px rgba(245,190,68,0.52),0 0 0 6px rgba(153,27,27,0.20),0 22px 56px -14px rgba(0,0,0,0.94),0 0 44px -6px rgba(245,158,11,0.24);"
        >
          <img
            src="/rider-splash-logo.png"
            alt="Bailen Food Hub Rider"
            style="width:100%;height:100%;object-fit:contain;"
          />
        </div>
        <p style="margin:0 0 8px;font-family:'Playfair Display',Georgia,serif;font-size:clamp(1.22rem,4.9vw,1.62rem);font-weight:700;line-height:1.18;letter-spacing:0.06em;text-transform:uppercase;color:#FAF6EE;">
          BAILEN FOOD HUB RIDER
        </p>
        <p style="margin:0;font-size:13px;font-weight:500;color:#E8C97E;letter-spacing:0.025em;">
          Delivering Happiness Across Bailen
        </p>
      </div>
    </div>
    `
                    );
                },
              },
            },
          ]
        : isAdminBuild
        ? [
            {
              name: 'admin-html-branding',
              transformIndexHtml: {
                order: 'pre' as const,
                handler(html: string) {
                  return html
                    .replace('<meta name="theme-color" content="#141416" />', '<meta name="theme-color" content="#060608" />')
                    .replace('<title>Bailen Food Hub Delivery</title>', '<title>Bailen Food Hub Admin</title>')
                    .replace(
                      '<meta name="apple-mobile-web-app-title" content="Bailen Hub" />',
                      '<meta name="apple-mobile-web-app-title" content="BFH Admin" />'
                    )
                    .replace(
                      '<link rel="icon" type="image/png" href="/pwa-192x192.png" />',
                      '<link rel="icon" type="image/png" href="/admin-icon-192x192.png" />'
                    )
                    .replace(
                      '<link rel="apple-touch-icon" href="/apple-touch-icon.png" />',
                      '<link rel="apple-touch-icon" href="/admin-apple-touch-icon.png" />'
                    )
                    .replace(
                      '<meta property="og:title" content="Bailen Food Hub Delivery" />',
                      '<meta property="og:title" content="Bailen Food Hub Admin" />'
                    )
                    .replace(
                      /<div id="root">[\s\S]*?(?=<script type="module")/,
                      `<div id="root">
      <div
        style="position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:max(1.5rem,env(safe-area-inset-top)) max(1.5rem,env(safe-area-inset-right)) max(1.25rem,env(safe-area-inset-bottom)) max(1.5rem,env(safe-area-inset-left));background:radial-gradient(ellipse 92% 68% at 50% 40%,#210A0C 0%,#0F090A 46%,#060608 100%);color:#FAF6EE;text-align:center;font-family:'Plus Jakarta Sans',system-ui,-apple-system,sans-serif;"
      >
        <div
          style="width:clamp(142px,39vw,196px);height:clamp(142px,39vw,196px);border-radius:24%;background:radial-gradient(circle at 50% 42%,#1B1012 0%,#0D090A 72%,#060608 100%);padding:2.2%;display:flex;align-items:center;justify-content:center;margin-bottom:24px;box-shadow:0 0 0 1px rgba(245,190,68,0.45),0 0 0 6px rgba(153,27,27,0.16),0 22px 56px -14px rgba(0,0,0,0.94),0 0 44px -6px rgba(245,158,11,0.24);"
        >
          <img
            src="/admin-splash-logo.png"
            alt="Bailen Food Hub Admin"
            style="width:100%;height:100%;object-fit:contain;"
          />
        </div>
        <p style="margin:0 0 8px;font-family:'Playfair Display',Georgia,serif;font-size:clamp(1.20rem,4.8vw,1.58rem);font-weight:700;line-height:1.18;letter-spacing:0.06em;text-transform:uppercase;color:#FAF6EE;">
          BAILEN FOOD HUB ADMIN
        </p>
        <p style="margin:0;font-size:13px;font-weight:500;color:#F2CE74;letter-spacing:0.03em;">
          Management Dashboard
        </p>
      </div>
    </div>
    `
                    );
                },
              },
            },
          ]
        : []),
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: null,
        includeAssets: isRiderBuild
          ? [
              'favicon.ico',
              'rider-apple-touch-icon.png',
              'rider-icon-192x192.png',
              'rider-icon-512x512.png',
              'rider-icon-maskable-512x512.png',
              'rider-splash-logo.png',
              'offline.html',
              'rider-manifest.webmanifest',
            ]
          : isAdminBuild
          ? [
              'favicon.ico',
              'admin-apple-touch-icon.png',
              'admin-icon-192x192.png',
              'admin-icon-512x512.png',
              'admin-icon-maskable-512x512.png',
              'admin-splash-logo.png',
              'offline.html',
              'admin-manifest.webmanifest',
            ]
          : [
              'favicon.ico',
              'apple-touch-icon.png',
              'pwa-192x192.png',
              'pwa-512x512.png',
              'pwa-maskable-512x512.png',
              'offline.html',
              'rider-manifest.webmanifest',
              'admin-manifest.webmanifest',
            ],
        manifest: isRiderBuild
          ? {
              id: '/rider/',
              name: 'Bailen Food Hub Rider',
              short_name: 'BFH Rider',
              description:
                'Official Bailen Food Hub delivery rider portal for Bailen, Cavite Cash on Delivery operations.',
              start_url: '/rider/login',
              scope: '/',
              display: 'standalone',
              orientation: 'portrait',
              theme_color: '#070709',
              background_color: '#070709',
              categories: ['business', 'food'],
              icons: [
                {
                  src: '/rider-icon-192x192.png',
                  sizes: '192x192',
                  type: 'image/png',
                  purpose: 'any',
                },
                {
                  src: '/rider-icon-512x512.png',
                  sizes: '512x512',
                  type: 'image/png',
                  purpose: 'any',
                },
                {
                  src: '/rider-icon-maskable-512x512.png',
                  sizes: '512x512',
                  type: 'image/png',
                  purpose: 'maskable',
                },
              ],
            }
          : isAdminBuild
          ? {
              id: '/admin/',
              name: 'Bailen Food Hub Admin',
              short_name: 'BFH Admin',
              description:
                'Official Bailen Food Hub Administration Management Dashboard for orders, sellers, riders, delivery coverage, and store operations.',
              start_url: '/admin',
              scope: '/',
              display: 'standalone',
              orientation: 'portrait',
              theme_color: '#060608',
              background_color: '#060608',
              categories: ['business', 'productivity'],
              icons: [
                {
                  src: '/admin-icon-192x192.png',
                  sizes: '192x192',
                  type: 'image/png',
                  purpose: 'any',
                },
                {
                  src: '/admin-icon-512x512.png',
                  sizes: '512x512',
                  type: 'image/png',
                  purpose: 'any',
                },
                {
                  src: '/admin-icon-maskable-512x512.png',
                  sizes: '512x512',
                  type: 'image/png',
                  purpose: 'maskable',
                },
              ],
            }
          : {
              id: '/',
              name: 'Bailen Food Hub',
              short_name: 'Bailen Hub',
              description: 'Bailen Food Hub — Order • Enjoy • Be Happy. Local food delivery in Bailen, Cavite.',
              start_url: '/',
              scope: '/',
              display: 'standalone',
              orientation: 'portrait',
              theme_color: '#141416',
              background_color: '#141416',
              categories: ['food', 'shopping'],
              icons: [
                {
                  src: '/pwa-192x192.png',
                  sizes: '192x192',
                  type: 'image/png',
                  purpose: 'any',
                },
                {
                  src: '/pwa-512x512.png',
                  sizes: '512x512',
                  type: 'image/png',
                  purpose: 'any',
                },
                {
                  src: '/pwa-maskable-512x512.png',
                  sizes: '512x512',
                  type: 'image/png',
                  purpose: 'maskable',
                },
              ],
            },
        workbox: {
          maximumFileSizeToCacheInBytes: 12 * 1024 * 1024,
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
          globIgnores: ['**/uploads/**', '**/firebase-messaging-sw.js', '**/assets/aistudio/**'],
          navigateFallback: '/index.html',
          navigateFallbackDenylist:
            isRiderBuild || isAdminBuild
              ? [/^\/api\//, /^\/uploads\//, /^\/__\//]
              : [/^\/api\//, /^\/uploads\//, /^\/rider(?:\/|$)/, /^\/__\//],
          runtimeCaching: [
            {
              // Serve Rider Portal HTML shell from network first so /rider/* always gets rider-manifest.webmanifest, with offline fallback
              urlPattern: ({ request, url }) =>
                request.mode === 'navigate' &&
                (url.pathname === '/rider' || url.pathname.startsWith('/rider/')),
              handler: 'NetworkFirst',
              options: {
                cacheName: 'bfh-rider-shell',
                networkTimeoutSeconds: 4,
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 7,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              // Never cache live API endpoints so menu, price, and order updates are always fresh
              urlPattern: ({ url }) => url.pathname.startsWith('/api/'),
              handler: 'NetworkOnly',
            },
            {
              // Never cache Firestore or Firebase auth/API calls
              urlPattern: /^https:\/\/(firestore|identitytoolkit|securetoken|firebaseinstallations)\.googleapis\.com\/.*/i,
              handler: 'NetworkOnly',
            },
            {
              // Always check network first for uploaded dish/banner photos so edited images appear immediately
              urlPattern: ({ url }) => url.pathname.startsWith('/uploads/'),
              handler: 'NetworkFirst',
              options: {
                cacheName: 'bfh-media-uploads',
                networkTimeoutSeconds: 4,
                expiration: {
                  maxEntries: 60,
                  maxAgeSeconds: 60 * 60 * 24,
                },
              },
            },
            {
              urlPattern: /^https:\/\/firebasestorage\.googleapis\.com\/.*/i,
              handler: 'NetworkFirst',
              options: {
                cacheName: 'bfh-firebase-storage',
                networkTimeoutSeconds: 4,
                expiration: {
                  maxEntries: 60,
                  maxAgeSeconds: 60 * 60 * 24,
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.(googleapis|gstatic)\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'bfh-google-fonts',
                expiration: {
                  maxEntries: 20,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      sourcemap: false,
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
