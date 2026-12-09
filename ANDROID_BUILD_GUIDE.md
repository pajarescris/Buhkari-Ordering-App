# BUHKARI HOUSE — Android Studio & APK Build Guide

This application is a mobile-first React + Vite + Firebase application pre-configured with **Capacitor** (`capacitor.config.ts`) and native Android hardware back-button support (`@capacitor/app`).

> **Note:** No APK file is pre-built inside the web preview environment. Follow the steps below on a workstation with **Node.js 20+**, **JDK 17+**, and **Android Studio** installed to generate the Android Studio project and build your Debug or Release APK.

## 1. Prerequisites

- Node.js 20+ and npm
- Java Development Kit (JDK) 17 or 21
- Android Studio (Ladybug or newer) with Android SDK Platform 34+

## 2. Install Dependencies & Build Web Bundle

```bash
npm install
npm install @capacitor/android
npm run build
```

This builds the production web assets into `dist/` (including `src/assets/images/*` and `public/assets/*`).

## 3. Generate the Android Studio Project

Run once to scaffold the `android/` native project directory:

```bash
npx cap add android
```

Sync the compiled web assets and Capacitor plugins (`@capacitor/app`) into Android:

```bash
npx cap sync android
```

## 4. Configure Firebase Auth for Android WebView

In the Firebase Console (**Authentication → Settings → Authorized domains**), ensure `localhost` is listed (Capacitor serves bundled Android assets over `https://localhost` via `server.androidScheme: "https"`).

## 5. Build the APK in Android Studio

Open the native Android project:

```bash
npx cap open android
```

Inside Android Studio:
1. Wait for Gradle Sync to complete.
2. For testing on an Android device: **Build → Build Bundle(s) / APK(s) → Build APK(s)**.
   - Output location: `android/app/build/outputs/apk/debug/app-debug.apk`
3. For Google Play or production distribution: **Build → Generate Signed App Bundle / APK** using your release keystore.

### Command-Line Debug APK Build (Optional)

```bash
cd android
./gradlew assembleDebug
```

## 6. Enable Native Android Push Notifications (Firebase Cloud Messaging)

The app already wires `@capacitor/push-notifications` at runtime (`src/lib/fcm.ts`), registers device tokens with `POST /api/push/token`, and targets Android notification channel `buhkari_house_alerts`.

To activate background/closed-app Android push notifications in your compiled APK:
1. Install the Capacitor Push plugin in your local project:
   ```bash
   npm install @capacitor/push-notifications
   npx cap sync android
   ```
2. In the Firebase Console (**Project Settings → Your apps → Add Android app**), register package ID `com.buhkarihouse.delivery`, download `google-services.json`, and place it at `android/app/google-services.json`.
3. Confirm `<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />` is present in `android/app/src/main/AndroidManifest.xml` (required for Android 13+ / API 33+).
4. For Chrome/PWA Web Push on desktop & Android browsers, add your Firebase Cloud Messaging Web Push certificate key as `VITE_FIREBASE_VAPID_KEY` in your environment variables.

