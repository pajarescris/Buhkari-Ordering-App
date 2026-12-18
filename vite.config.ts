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

  return {
    define: {
      __BFH_APP_TARGET__: JSON.stringify(appTarget),
      __BFH_VERSION_CODE__: JSON.stringify(appVersionCode),
      __BFH_VERSION_NAME__: JSON.stringify(appVersionName),
    },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: null,
        includeAssets: [
          'favicon.ico',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
          'offline.html',
          'rider-manifest.webmanifest',
        ],
        manifest: {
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
          maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
          globIgnores: ['**/uploads/**', '**/firebase-messaging-sw.js', '**/assets/aistudio/**'],
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api\//, /^\/uploads\//, /^\/rider(?:\/|$)/, /^\/__\//],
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
