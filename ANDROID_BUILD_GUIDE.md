# BUHKARI HOUSE — Android APK Build Guide (GitHub Actions & Android Studio)

This application is pre-configured with **Capacitor** (`capacitor.config.ts`), native Android hardware back-button support (`@capacitor/app`), GPS location & Google Maps navigation intents (`scripts/configure-android-manifest.mjs`), and an automated **GitHub Actions** workflow (`.github/workflows/build-android-apk.yml`) that compiles installable Android `.apk` files directly in the cloud.

---

## Option 1 (Recommended — No Android Studio Required): Build APK via GitHub Actions

You can build an installable APK for **BUHKARI HOUSE (Customer & Admin App)**, **BUHKARI Rider (Rider Portal)**, or **both at once** directly on GitHub for free:

### Step 1: Export / Push This Project to GitHub
1. In AI Studio, click **Save / Export to GitHub** (or push this repository to your GitHub account).
2. Make sure the `.github/workflows/build-android-apk.yml` file is included in your repository's default branch (`main`).

### Step 2: Run the Android APK Workflow on GitHub
1. Open your GitHub repository in a browser and click the **Actions** tab.
2. In the left sidebar, click **Build Android APK (BUHKARI HOUSE)**.
3. Click the **Run workflow** dropdown button on the right:
   - **Which Android APK to build**:
     - `customer` — builds **BUHKARI HOUSE** (`com.buhkarihouse.delivery`)
     - `rider` — builds **BUHKARI Rider** (`com.buhkarihouse.rider`, opens directly to `/rider`)
     - `both` — builds both APKs in parallel!
   - **Optional custom backend URL (`site_url`)**: Leave this **blank** (default) so the APK bundles the app locally and opens directly inside the Android app without redirecting to Chrome. Only enter a URL if you host your own custom domain (never use an `ais-pre-` or `ais-dev-` preview link, as Google's preview cookie check redirects Android WebViews to Chrome).
   - **APK build type**: Choose `debug` for an immediately installable APK (no keystore required), or `release` if you have configured signing secrets below.
4. Click the green **Run workflow** button and wait about **3–5 minutes**.

### Step 3: Download & Install the APK on Android
1. Click the completed workflow run (green checkmark).
2. Scroll down to **Artifacts** and download:
   - `buhkari-customer-debug-apk` → unzip to get `buhkari-house-debug-v1.0.x.apk`
   - `buhkari-rider-debug-apk` → unzip to get `buhkari-rider-debug-v1.0.x.apk`
3. Copy the `.apk` to your Android phone, tap it, allow **Install unknown apps** if prompted, and install.

### Important Notes for Installed APKs
- **Standalone Native Mode (No Chrome Redirect)**: By default, the APK loads the bundled BUHKARI HOUSE interface inside Android (`https://localhost`) and syncs menus, delivery areas, saved addresses, GPS pins, orders, chat, and notifications directly with Firebase Firestore and Firebase Auth.
- **Native Google Sign-In inside the Android APK**: The APK uses native Android Credential Manager (`@capgo/capacitor-social-login`) with Firebase `signInWithCredential`. For Google to authorize your GitHub-built APK, perform a one-time setup in **Firebase Console → Project Settings → Your apps → Add Android app**:
  1. Register package name `com.buhkarihouse.delivery` (and `com.buhkarihouse.rider` if building the Rider APK).
  2. Copy the **SHA-1** fingerprint printed in your completed GitHub Actions run **Summary** page and paste it into the Android app's **SHA certificate fingerprints** in Firebase Console. (The workflow caches the debug keystore so the SHA-1 stays consistent across rebuilds; Email & Password sign-in also works immediately without SHA-1 setup.)
- **GPS & Google Maps Navigation**: The workflow automatically injects `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `POST_NOTIFICATIONS`, and Google Maps `<queries>` intents so **PIN YOUR DELIVERY LOCATION** and **NAVIGATE TO CUSTOMER** work natively.
- **Optional GitHub Repository Secrets** (*Settings → Secrets and variables → Actions*):
  - `VITE_GOOGLE_MAPS_API_KEY` (recommended if you want interactive Google Maps tiles inside the GitHub-built APK's delivery pin picker)
  - `ANDROID_DEBUG_KEYSTORE_BASE64` (optional permanent debug keystore so SHA-1 never resets even after GitHub's 7-day cache expiration)
  - `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` (for Play Store / signed release APKs)
  - `GOOGLE_SERVICES_JSON_BASE64` (base64-encoded `google-services.json` from Firebase Console if enabling native Capacitor FCM push)
  - **Bailen AI Assistant inside standalone APKs (2 easy ways):**
    1. **Published Website Bridge (No Blaze plan or rebuild needed):** Publish your app to a public `https://` URL (e.g. Cloud Run via AI Studio **Publish**, never `ais-dev-` / `ais-pre-` preview links). Open the published site once as Admin — or paste its URL in **Admin Panel → Messages → Support Tickets → Mobile APK Connection** — and every installed Android APK automatically discovers and uses it via Firestore (`platformSettings/backend`).
    2. **Firebase Cloud Function (`bailenAiAssistant`):** Add `FIREBASE_TOKEN` (or `FIREBASE_SERVICE_ACCOUNT`) + `GEMINI_API_KEY` to GitHub Repository Secrets and run **Deploy Firebase Cloud Functions** (or run `firebase deploy --only functions:bailenAiAssistant` locally with `functions/.env`).

---

## Option 2: Build Locally in Android Studio

Follow these steps on a computer with **Node.js 24+**, **JDK 21**, and **Android Studio** installed:

```bash
npm install
npm install --no-save @capacitor/android@9.0.0
VITE_DEFAULT_PORTAL=customer npm run build
CAPACITOR_APP_TARGET=customer npx cap add android
node scripts/configure-android-manifest.mjs
CAPACITOR_APP_TARGET=customer npx cap sync android
npx cap open android
```

Inside Android Studio:
1. Wait for Gradle Sync to complete.
2. For testing on an Android device: **Build → Build Bundle(s) / APK(s) → Build APK(s)** (`android/app/build/outputs/apk/debug/app-debug.apk`).
3. For Google Play or production distribution: **Build → Generate Signed App Bundle / APK**.

### Command-Line Debug APK Build
```bash
cd android
./gradlew assembleDebug
```
