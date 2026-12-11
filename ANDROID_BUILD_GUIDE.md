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
   - **Live published BUHKARI HOUSE URL**: Keep the pre-filled published HTTPS URL (or replace it with your own custom domain if you deploy elsewhere). Using your live HTTPS URL ensures `/api/*`, Cloud SQL orders, Firestore real-time sync, and Google Maps pin picking all work seamlessly inside the APK.
   - **APK build type**: Choose `debug` for an immediately installable APK (no keystore required), or `release` if you have configured signing secrets below.
4. Click the green **Run workflow** button and wait about **3–5 minutes**.

### Step 3: Download & Install the APK on Android
1. Click the completed workflow run (green checkmark).
2. Scroll down to **Artifacts** and download:
   - `buhkari-customer-debug-apk` → unzip to get `buhkari-house-debug-v1.0.x.apk`
   - `buhkari-rider-debug-apk` → unzip to get `buhkari-rider-debug-v1.0.x.apk`
3. Copy the `.apk` to your Android phone, tap it, allow **Install unknown apps** if prompted, and install.

### Important Notes for Installed APKs
- **Sign-In inside Android WebView**: Email & Password login works directly inside the APK WebView. Google blocks browser-popup Google Sign-In (`signInWithPopup`) inside standard Android WebViews (`403 disallowed_useragent`); for seamless Google Sign-In on Android phones, customers can either use Email & Password in the APK or install the **BUHKARI HOUSE PWA** directly from Android Chrome.
- **GPS & Google Maps Navigation**: The workflow automatically injects `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `POST_NOTIFICATIONS`, and Google Maps `<queries>` intents so **PIN YOUR DELIVERY LOCATION** and **NAVIGATE TO CUSTOMER** work natively.
- **Optional GitHub Secrets for Signed Release APKs & Native Push**:
  - `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` (for Play Store / signed release APKs)
  - `GOOGLE_SERVICES_JSON_BASE64` (base64-encoded `google-services.json` from Firebase Console if enabling native Capacitor FCM push)

---

## Option 2: Build Locally in Android Studio

Follow these steps on a computer with **Node.js 24+**, **JDK 21**, and **Android Studio** installed:

```bash
npm install
npm install --no-save @capacitor/android@9.0.0
npm run build
CAPACITOR_APP_TARGET=customer CAPACITOR_SERVER_URL=https://ais-pre-l2sncqq2xuvevxhoaf52jo-320812388234.asia-east1.run.app npx cap add android
node scripts/configure-android-manifest.mjs
CAPACITOR_APP_TARGET=customer CAPACITOR_SERVER_URL=https://ais-pre-l2sncqq2xuvevxhoaf52jo-320812388234.asia-east1.run.app npx cap sync android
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
