#!/usr/bin/env node
import fs from 'fs';
import path from 'path';

const rootDir = process.cwd();
const androidDir = path.join(rootDir, 'android');
const manifestPath = path.join(androidDir, 'app', 'src', 'main', 'AndroidManifest.xml');
const buildGradlePath = path.join(androidDir, 'app', 'build.gradle');
const resDir = path.join(androidDir, 'app', 'src', 'main', 'res');

if (!fs.existsSync(manifestPath)) {
  console.error('AndroidManifest.xml not found at:', manifestPath);
  process.exit(1);
}

const appTarget = String(process.env.CAPACITOR_APP_TARGET || 'customer')
  .trim()
  .toLowerCase();
const defaultNotificationChannelId =
  appTarget === 'admin' ? 'buhkari_admin_notifications' : 'buhkari_updates';

// 1. Patch AndroidManifest.xml with GPS, Notification, and Google Maps / Phone intent queries
let manifest = fs.readFileSync(manifestPath, 'utf8');

const requiredPermissions = [
  'android.permission.INTERNET',
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.VIBRATE',
];

for (const perm of requiredPermissions) {
  if (!manifest.includes(perm)) {
    manifest = manifest.replace(
      '<application',
      `    <uses-permission android:name="${perm}" />\n\n    <application`
    );
  }
}

if (!manifest.includes('android.hardware.location.gps')) {
  manifest = manifest.replace(
    '<application',
    `    <uses-feature android:name="android.hardware.location.gps" android:required="false" />\n\n    <application`
  );
}

if (!manifest.includes('<queries>')) {
  const queriesBlock = `    <queries>
        <package android:name="com.google.android.apps.maps" />
        <intent>
            <action android:name="android.intent.action.VIEW" />
            <data android:scheme="geo" />
        </intent>
        <intent>
            <action android:name="android.intent.action.VIEW" />
            <data android:scheme="https" />
        </intent>
        <intent>
            <action android:name="android.intent.action.DIAL" />
            <data android:scheme="tel" />
        </intent>
    </queries>\n\n    <application`;
  manifest = manifest.replace('<application', queriesBlock);
}

if (!manifest.includes('com.google.firebase.messaging.default_notification_channel_id')) {
  manifest = manifest.replace(
    '</application>',
    `        <meta-data
            android:name="com.google.firebase.messaging.default_notification_channel_id"
            android:value="${defaultNotificationChannelId}" />
        <meta-data
            android:name="com.google.firebase.messaging.default_notification_icon"
            android:resource="@mipmap/ic_launcher" />
    </application>`
  );
} else {
  manifest = manifest.replace(
    /(<meta-data\s+android:name="com\.google\.firebase\.messaging\.default_notification_channel_id"\s+android:value=")[^"]*("\s*\/>)/,
    `$1${defaultNotificationChannelId}$2`
  );
}

fs.writeFileSync(manifestPath, manifest, 'utf8');
console.log('Updated AndroidManifest.xml with location, notification, and navigation permissions.');

// 2. Bump versionCode / versionName from GitHub Actions run number when provided
const runNumber = Number.parseInt(process.env.ANDROID_VERSION_CODE || process.env.GITHUB_RUN_NUMBER || '', 10);
if (Number.isFinite(runNumber) && runNumber > 0 && fs.existsSync(buildGradlePath)) {
  let gradle = fs.readFileSync(buildGradlePath, 'utf8');
  gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${runNumber}`);
  const versionName = process.env.ANDROID_VERSION_NAME || `1.0.${runNumber}`;
  gradle = gradle.replace(/versionName\s+"[^"]+"/, `versionName "${versionName}"`);
  fs.writeFileSync(buildGradlePath, gradle, 'utf8');
  console.log(`Updated build.gradle versionCode=${runNumber}, versionName=${versionName}`);
}

// 3. Apply Bailen Food Hub icon to Android mipmap folders and adaptive background
const sourceIcon = path.join(rootDir, 'public', 'pwa-512x512.png');
const sourceAdaptiveForeground = path.join(rootDir, 'public', 'pwa-maskable-512x512.png');
if (fs.existsSync(sourceIcon) && fs.existsSync(resDir)) {
  const mipmapDirs = ['mipmap-mdpi', 'mipmap-hdpi', 'mipmap-xhdpi', 'mipmap-xxhdpi', 'mipmap-xxxhdpi'];
  for (const dirName of mipmapDirs) {
    const targetDir = path.join(resDir, dirName);
    if (!fs.existsSync(targetDir)) continue;
    for (const fileName of ['ic_launcher.png', 'ic_launcher_round.png', 'ic_launcher_foreground.png']) {
      const dest = path.join(targetDir, fileName);
      if (fs.existsSync(dest)) {
        const iconSrc =
          fileName === 'ic_launcher_foreground.png' && fs.existsSync(sourceAdaptiveForeground)
            ? sourceAdaptiveForeground
            : sourceIcon;
        fs.copyFileSync(iconSrc, dest);
      }
    }
  }

  const bgColorsPath = path.join(resDir, 'values', 'ic_launcher_background.xml');
  if (fs.existsSync(bgColorsPath)) {
    const bgXml = fs
      .readFileSync(bgColorsPath, 'utf8')
      .replace(/#[0-9a-fA-F]{6,8}/, '#FFFFFF');
    fs.writeFileSync(bgColorsPath, bgXml, 'utf8');
  }
  console.log('Applied Bailen Food Hub launcher icon and #FFFFFF adaptive background.');
}

// 4. Guard @capacitor/push-notifications against uncaught IllegalStateException when
// google-services.json is absent or FirebaseApp is not initialized on Android.
const pushPluginPath = path.join(
  rootDir,
  'node_modules',
  '@capacitor',
  'push-notifications',
  'android',
  'src',
  'main',
  'java',
  'com',
  'capacitorjs',
  'plugins',
  'pushnotifications',
  'PushNotificationsPlugin.java'
);
if (fs.existsSync(pushPluginPath)) {
  let javaSrc = fs.readFileSync(pushPluginPath, 'utf8');
  if (!javaSrc.includes('BUHKARI_SAFE_FCM_GUARD')) {
    const registerPattern =
      /public void register\(PluginCall call\) \{\s*FirebaseMessaging\.getInstance\(\)\.setAutoInitEnabled\(true\);\s*FirebaseMessaging\.getInstance\(\)\s*\.getToken\(\)\s*\.addOnCompleteListener\(\(task\) -> \{\s*if \(!task\.isSuccessful\(\)\) \{\s*sendError\(task\.getException\(\)\.getLocalizedMessage\(\)\);\s*return;\s*\}\s*sendToken\(task\.getResult\(\)\);\s*\}\);\s*call\.resolve\(\);\s*\}/;
    const safeRegister = `public void register(PluginCall call) {
        // BUHKARI_SAFE_FCM_GUARD: never crash the Android app if FirebaseApp is uninitialized
        try {
            FirebaseMessaging.getInstance().setAutoInitEnabled(true);
            FirebaseMessaging.getInstance()
                .getToken()
                .addOnCompleteListener((task) -> {
                    if (!task.isSuccessful()) {
                        Exception ex = task.getException();
                        sendError(ex != null && ex.getLocalizedMessage() != null ? ex.getLocalizedMessage() : "FCM token fetch failed");
                        return;
                    }
                    sendToken(task.getResult());
                });
            call.resolve();
        } catch (Exception ex) {
            sendError(ex.getLocalizedMessage() != null ? ex.getLocalizedMessage() : "Firebase Messaging is not initialized");
            call.resolve();
        }
    }`;
    if (registerPattern.test(javaSrc)) {
      javaSrc = javaSrc.replace(registerPattern, safeRegister);
      fs.writeFileSync(pushPluginPath, javaSrc, 'utf8');
      console.log('Patched PushNotificationsPlugin.java with safe FirebaseApp guard.');
    }
  }
}

// 5. Dedicated Rider & Admin APKs ONLY: Configure Android WindowInsets and System Bars natively
// so the WebView starts cleanly below the status bar / display cutout and ends cleanly above
// the bottom Android navigation bar (and soft keyboard) across Android 10–16+, without
// altering the web browser layout or affecting the Customer APK.
// For the Admin APK, also create the high-importance "Buhkari House Admin Notifications" channel
// natively on launch so background/closed FCM pushes always play sound and vibrate.
if (appTarget === 'rider' || appTarget === 'admin') {
  const targetPkgName =
    appTarget === 'admin' ? 'com.buhkarihouse.admin' : 'com.buhkarihouse.rider';
  const targetPkgLeaf = appTarget === 'admin' ? 'admin' : 'rider';
  const targetLabel = appTarget === 'admin' ? 'Admin' : 'Rider';
  const targetMainActivityPath = path.join(
    androidDir,
    'app',
    'src',
    'main',
    'java',
    'com',
    'buhkarihouse',
    targetPkgLeaf,
    'MainActivity.java'
  );

  if (fs.existsSync(targetMainActivityPath)) {
    const adminChannelImports =
      appTarget === 'admin'
        ? `import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
`
        : '';
    const adminChannelCall =
      appTarget === 'admin'
        ? '\n        createAdminNotificationChannel();\n        attachAdminPrintBridge();'
        : '';
    const adminChannelMethod =
      appTarget === 'admin'
        ? `
    private void createAdminNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null) {
            return;
        }
        NotificationChannel channel = new NotificationChannel(
            "buhkari_admin_notifications",
            "Bailen Food Hub Admin Notifications",
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("Real-time alerts for new orders, order status updates, rider delivery progress, and customer messages.");
        channel.enableLights(true);
        channel.enableVibration(true);
        channel.setVibrationPattern(new long[] { 0, 250, 150, 250 });
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        Uri defaultSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        AudioAttributes audioAttributes = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        channel.setSound(defaultSound, audioAttributes);
        manager.createNotificationChannel(channel);
    }

    private void attachAdminPrintBridge() {
        if (getBridge() == null || getBridge().getWebView() == null) {
            return;
        }
        getBridge().getWebView().addJavascriptInterface(new AdminPrintBridge(), "BuhkariAndroidPrint");
    }

    private class AdminPrintBridge {
        @JavascriptInterface
        public void printReceipt(final String jobName) {
            runOnUiThread(() -> {
                if (getBridge() == null || getBridge().getWebView() == null) {
                    return;
                }
                WebView webView = getBridge().getWebView();
                PrintManager printManager = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                if (printManager == null) {
                    return;
                }
                String safeJobName = (jobName != null && !jobName.trim().isEmpty())
                    ? jobName.trim()
                    : "Bailen-Food-Hub-Receipt";
                PrintDocumentAdapter adapter = webView.createPrintDocumentAdapter(safeJobName);
                printManager.print(safeJobName, adapter, new PrintAttributes.Builder().build());
            });
        }
    }
`
        : '';

    const mainActivitySrc = `package ${targetPkgName};

${adminChannelImports}import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private static final int SYSTEM_BAR_COLOR = Color.parseColor("#141416");

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);${adminChannelCall}
        configureSystemBarsAndInsets();
    }

    @Override
    public void onResume() {
        super.onResume();
        applySystemBarAppearance();
        View contentView = findViewById(android.R.id.content);
        if (contentView != null) {
            ViewCompat.requestApplyInsets(contentView);
        }
    }

    @SuppressWarnings("deprecation")
    private void configureSystemBarsAndInsets() {
        Window window = getWindow();
        if (window == null) {
            return;
        }

        // Consistently manage edge-to-edge insets at the native Android container level so
        // the WebView always starts below the status bar/cutout and above the navigation bar
        // on Android 10 through Android 16+ without touching the web app layout.
        WindowCompat.setDecorFitsSystemWindows(window, false);

        if (Build.VERSION.SDK_INT < 35) {
            window.setStatusBarColor(SYSTEM_BAR_COLOR);
            window.setNavigationBarColor(SYSTEM_BAR_COLOR);
        }

        window.getDecorView().setBackgroundColor(SYSTEM_BAR_COLOR);
        applySystemBarAppearance();

        View contentView = findViewById(android.R.id.content);
        if (contentView != null) {
            contentView.setBackgroundColor(SYSTEM_BAR_COLOR);
            ViewCompat.setOnApplyWindowInsetsListener(contentView, (view, windowInsets) -> {
                Insets systemBars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
                int bottomInset = Math.max(systemBars.bottom, ime.bottom);
                view.setPadding(
                    systemBars.left,
                    systemBars.top,
                    systemBars.right,
                    bottomInset
                );
                return WindowInsetsCompat.CONSUMED;
            });
            ViewCompat.requestApplyInsets(contentView);
        }
    }

    private void applySystemBarAppearance() {
        Window window = getWindow();
        if (window == null) {
            return;
        }
        View decorView = window.getDecorView();
        WindowInsetsControllerCompat controller =
            WindowCompat.getInsetsController(window, decorView);
        if (controller != null) {
            // Preserve visible light/white system icons on the dark #141416 header theme
            controller.setAppearanceLightStatusBars(false);
            controller.setAppearanceLightNavigationBars(false);
        }
    }${adminChannelMethod}}
`;
    fs.writeFileSync(targetMainActivityPath, mainActivitySrc, 'utf8');
    console.log(
      `Configured ${targetLabel} MainActivity.java (${targetPkgName}) with native Android WindowInsets and status/navigation bar handling.`
    );
  } else {
    console.warn(`${targetLabel} MainActivity.java not found at expected path:`, targetMainActivityPath);
  }

  // Match cold-launch Android theme status/navigation bars to the #141416 dark header
  const stylesPath = path.join(resDir, 'values', 'styles.xml');
  if (fs.existsSync(stylesPath)) {
    let stylesXml = fs.readFileSync(stylesPath, 'utf8');
    if (!stylesXml.includes('android:statusBarColor')) {
      stylesXml = stylesXml.replace(
        /<style name="AppTheme\.NoActionBar"[^>]*>/,
        (match) =>
          `${match}
        <item name="android:statusBarColor">#141416</item>
        <item name="android:navigationBarColor">#141416</item>
        <item name="android:windowLightStatusBar">false</item>
        <item name="android:windowBackground">#141416</item>`
      );
      fs.writeFileSync(stylesPath, stylesXml, 'utf8');
      console.log(
        `Updated ${targetLabel} Android styles.xml with dark #141416 status and navigation bar theme.`
      );
    }
  }
}

// 6. Customer APK: Create the high-importance "buhkari_updates" Android notification channel
// natively on launch so background/closed-app FCM notifications always display with sound,
// vibration, and heads-up visibility on Android 8-16+ without altering the Customer APK layout.
if (appTarget === 'customer') {
  const customerMainActivityPath = path.join(
    androidDir,
    'app',
    'src',
    'main',
    'java',
    'com',
    'buhkarihouse',
    'delivery',
    'MainActivity.java'
  );

  if (fs.existsSync(customerMainActivityPath)) {
    const customerMainActivitySrc = `package com.buhkarihouse.delivery;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        createCustomerNotificationChannel();
    }

    private void createCustomerNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null) {
            return;
        }
        NotificationChannel channel = new NotificationChannel(
            "buhkari_updates",
            "Bailen Food Hub Alerts",
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("Live delivery order updates, restaurant messages, and promotions.");
        channel.enableLights(true);
        channel.enableVibration(true);
        channel.setVibrationPattern(new long[] { 0, 250, 150, 250 });
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        Uri defaultSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        AudioAttributes audioAttributes = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        channel.setSound(defaultSound, audioAttributes);
        manager.createNotificationChannel(channel);
    }
}
`;
    fs.writeFileSync(customerMainActivityPath, customerMainActivitySrc, 'utf8');
    console.log(
      'Configured Customer MainActivity.java (com.buhkarihouse.delivery) with native buhkari_updates notification channel.'
    );
  } else {
    console.warn('Customer MainActivity.java not found at expected path:', customerMainActivityPath);
  }
}



