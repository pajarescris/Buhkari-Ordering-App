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

// 1. Patch AndroidManifest.xml with GPS, Notification, APK Auto-Update Install, and Google Maps / Phone intent queries
let manifest = fs.readFileSync(manifestPath, 'utf8');

const requiredPermissions = [
  'android.permission.INTERNET',
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.VIBRATE',
  'android.permission.REQUEST_INSTALL_PACKAGES',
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

if (!manifest.includes('android:launchMode=')) {
  manifest = manifest.replace(
    /<activity\b(?![^>]*android:launchMode=)/,
    '<activity\n            android:launchMode="singleTask"'
  );
}

fs.writeFileSync(manifestPath, manifest, 'utf8');
console.log('Updated AndroidManifest.xml with location, notification, install-packages, singleTask launchMode, and navigation permissions.');

// 1b. Ensure res/xml/file_paths.xml exposes updates/ in cache and files dirs for FileProvider APK installs
const xmlDir = path.join(resDir, 'xml');
const filePathsPath = path.join(xmlDir, 'file_paths.xml');
fs.mkdirSync(xmlDir, { recursive: true });
if (fs.existsSync(filePathsPath)) {
  let filePathsXml = fs.readFileSync(filePathsPath, 'utf8');
  if (!filePathsXml.includes('apk_updates_cache')) {
    filePathsXml = filePathsXml.replace(
      '</paths>',
      `    <cache-path name="apk_updates_cache" path="updates/" />
    <files-path name="apk_updates_files" path="updates/" />
</paths>`
    );
    fs.writeFileSync(filePathsPath, filePathsXml, 'utf8');
    console.log('Updated res/xml/file_paths.xml with APK update paths.');
  }
} else {
  const defaultFilePaths = `<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
    <external-path name="my_images" path="." />
    <cache-path name="apk_updates_cache" path="updates/" />
    <files-path name="apk_updates_files" path="updates/" />
</paths>
`;
  fs.writeFileSync(filePathsPath, defaultFilePaths, 'utf8');
  console.log('Created res/xml/file_paths.xml with APK update paths.');
}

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

// 3. Apply app launcher icon assets to Android mipmap folders and adaptive background
if (appTarget === 'rider' && fs.existsSync(resDir)) {
  const riderResSrc = path.join(rootDir, 'resources', 'rider', 'android', 'res');
  const mipmapDirs = ['mipmap-mdpi', 'mipmap-hdpi', 'mipmap-xhdpi', 'mipmap-xxhdpi', 'mipmap-xxxhdpi'];

  // Remove conflicting Capacitor template launcher/splash resources (e.g. .webp icons,
  // mipmap-anydpi-v33 monochrome XML overrides, vector ic_launcher_foreground.xml,
  // and default drawable*/splash.png assets) so Rider assets always take 100% precedence.
  for (const entry of fs.readdirSync(resDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const entryDir = path.join(resDir, entry.name);
    if (/^mipmap-anydpi-v(?!26$)\d+/i.test(entry.name)) {
      fs.rmSync(entryDir, { recursive: true, force: true });
      continue;
    }
    if (entry.name.startsWith('mipmap-')) {
      for (const file of fs.readdirSync(entryDir)) {
        if (/^ic_launcher.*\.(webp|xml)$/i.test(file)) {
          fs.rmSync(path.join(entryDir, file), { force: true });
        }
      }
      continue;
    }
    if (entry.name.startsWith('drawable')) {
      for (const file of fs.readdirSync(entryDir)) {
        if (
          /^ic_launcher_(foreground|background)\./i.test(file) ||
          /^splash(\.9)?\.(png|jpg|jpeg|webp|xml)$/i.test(file)
        ) {
          fs.rmSync(path.join(entryDir, file), { force: true });
        }
      }
      continue;
    }
    if (/^values-night(?:-v\d+)?$/i.test(entry.name)) {
      const nightStyles = path.join(entryDir, 'styles.xml');
      if (fs.existsSync(nightStyles)) {
        fs.rmSync(nightStyles, { force: true });
      }
    }
  }

  for (const dirName of mipmapDirs) {
    const targetDir = path.join(resDir, dirName);
    fs.mkdirSync(targetDir, { recursive: true });
    for (const fileName of ['ic_launcher.png', 'ic_launcher_round.png', 'ic_launcher_foreground.png']) {
      const densitySrc = path.join(riderResSrc, dirName, fileName);
      const fallbackSrc =
        fileName === 'ic_launcher_foreground.png'
          ? path.join(rootDir, 'public', 'rider-icon-maskable-512x512.png')
          : path.join(rootDir, 'public', 'rider-icon-512x512.png');
      const iconSrc = fs.existsSync(densitySrc) ? densitySrc : fallbackSrc;
      if (fs.existsSync(iconSrc)) {
        fs.copyFileSync(iconSrc, path.join(targetDir, fileName));
      }
    }
  }

  // Adaptive icon background drawable (black, crimson & gold radial backdrop matching Rider logo)
  const drawableDir = path.join(resDir, 'drawable');
  fs.mkdirSync(drawableDir, { recursive: true });
  const riderAdaptiveBgXml = `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <gradient
        android:type="radial"
        android:gradientRadius="74%p"
        android:centerX="0.5"
        android:centerY="0.45"
        android:startColor="#280D10"
        android:centerColor="#13090B"
        android:endColor="#09090B" />
</shape>
`;
  fs.writeFileSync(path.join(drawableDir, 'rider_ic_launcher_background.xml'), riderAdaptiveBgXml, 'utf8');

  const anydpiDir = path.join(resDir, 'mipmap-anydpi-v26');
  fs.mkdirSync(anydpiDir, { recursive: true });
  const adaptiveIconXml = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@drawable/rider_ic_launcher_background" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
</adaptive-icon>
`;
  fs.writeFileSync(path.join(anydpiDir, 'ic_launcher.xml'), adaptiveIconXml, 'utf8');
  fs.writeFileSync(path.join(anydpiDir, 'ic_launcher_round.xml'), adaptiveIconXml, 'utf8');

  const valuesDir = path.join(resDir, 'values');
  fs.mkdirSync(valuesDir, { recursive: true });
  const bgColorsPath = path.join(valuesDir, 'ic_launcher_background.xml');
  if (fs.existsSync(bgColorsPath)) {
    const bgXml = fs
      .readFileSync(bgColorsPath, 'utf8')
      .replace(/#[0-9a-fA-F]{6,8}/, '#09090B');
    fs.writeFileSync(bgColorsPath, bgXml, 'utf8');
  } else {
    fs.writeFileSync(
      bgColorsPath,
      `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#09090B</color>\n</resources>\n`,
      'utf8'
    );
  }

  // Enforce official Android display label ("Bailen Food Hub Rider") across App Drawer, Home Screen, App Info & Recent Apps
  const stringsPath = path.join(valuesDir, 'strings.xml');
  if (fs.existsSync(stringsPath)) {
    let stringsXml = fs.readFileSync(stringsPath, 'utf8');
    stringsXml = stringsXml.includes('name="app_name"')
      ? stringsXml.replace(
          /(<string name="app_name">)[\s\S]*?(<\/string>)/,
          '$1Bailen Food Hub Rider$2'
        )
      : stringsXml.replace(
          '</resources>',
          '    <string name="app_name">Bailen Food Hub Rider</string>\n</resources>'
        );
    stringsXml = stringsXml.includes('name="title_activity_main"')
      ? stringsXml.replace(
          /(<string name="title_activity_main">)[\s\S]*?(<\/string>)/,
          '$1Bailen Food Hub Rider$2'
        )
      : stringsXml.replace(
          '</resources>',
          '    <string name="title_activity_main">Bailen Food Hub Rider</string>\n</resources>'
        );
    fs.writeFileSync(stringsPath, stringsXml, 'utf8');
  }

  // Ensure AndroidManifest.xml points cleanly to @mipmap/ic_launcher, @mipmap/ic_launcher_round, and @string/app_name
  let riderManifest = fs.readFileSync(manifestPath, 'utf8');
  riderManifest = riderManifest
    .replace(/(<application\b[^>]*android:icon=")[^"]*(")/, '$1@mipmap/ic_launcher$2')
    .replace(/(<application\b[^>]*android:roundIcon=")[^"]*(")/, '$1@mipmap/ic_launcher_round$2')
    .replace(/(<application\b[^>]*android:label=")[^"]*(")/, '$1@string/app_name$2');
  fs.writeFileSync(manifestPath, riderManifest, 'utf8');

  // Copy Rider native splash artwork (pre-padded for Android 12+ circular splash mask safety)
  const drawableNodpiDir = path.join(resDir, 'drawable-nodpi');
  fs.mkdirSync(drawableNodpiDir, { recursive: true });
  const riderSplashIconSrc = path.join(riderResSrc, 'drawable-nodpi', 'rider_splash_icon.png');
  const riderSplashFallback = path.join(rootDir, 'public', 'rider-splash-logo.png');
  if (fs.existsSync(riderSplashIconSrc)) {
    fs.copyFileSync(riderSplashIconSrc, path.join(drawableNodpiDir, 'rider_splash_icon.png'));
  } else if (fs.existsSync(riderSplashFallback)) {
    fs.copyFileSync(riderSplashFallback, path.join(drawableNodpiDir, 'rider_splash_icon.png'));
  }

  const riderLaunchSplashXml = `<?xml version="1.0" encoding="utf-8"?>
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
    <item>
        <shape android:shape="rectangle">
            <gradient
                android:type="radial"
                android:gradientRadius="78%p"
                android:centerX="0.5"
                android:centerY="0.42"
                android:startColor="#240B0E"
                android:centerColor="#110B0D"
                android:endColor="#070709" />
        </shape>
    </item>
    <item
        android:gravity="center"
        android:width="228dp"
        android:height="228dp"
        android:drawable="@drawable/rider_splash_icon" />
</layer-list>
`;
  fs.writeFileSync(path.join(drawableDir, 'rider_launch_splash.xml'), riderLaunchSplashXml, 'utf8');
  // Replace default @drawable/splash entry with the exact same Rider splash layer-list
  fs.writeFileSync(path.join(drawableDir, 'splash.xml'), riderLaunchSplashXml, 'utf8');

  console.log('Applied Bailen Food Hub Rider adaptive icons, display labels, and dark/red/gold splash resources.');
} else if (appTarget === 'admin' && fs.existsSync(resDir)) {
  const adminResSrc = path.join(rootDir, 'resources', 'admin', 'android', 'res');
  const mipmapDirs = ['mipmap-mdpi', 'mipmap-hdpi', 'mipmap-xhdpi', 'mipmap-xxhdpi', 'mipmap-xxxhdpi'];

  for (const dirName of mipmapDirs) {
    const targetDir = path.join(resDir, dirName);
    fs.mkdirSync(targetDir, { recursive: true });
    for (const fileName of ['ic_launcher.png', 'ic_launcher_round.png', 'ic_launcher_foreground.png']) {
      const densitySrc = path.join(adminResSrc, dirName, fileName);
      const fallbackSrc =
        fileName === 'ic_launcher_foreground.png'
          ? path.join(rootDir, 'public', 'admin-icon-maskable-512x512.png')
          : path.join(rootDir, 'public', 'admin-icon-512x512.png');
      const iconSrc = fs.existsSync(densitySrc) ? densitySrc : fallbackSrc;
      if (fs.existsSync(iconSrc)) {
        fs.copyFileSync(iconSrc, path.join(targetDir, fileName));
      }
    }
  }

  // Adaptive icon background drawable (premium black, crimson & gold radial backdrop matching Admin artwork)
  const drawableDir = path.join(resDir, 'drawable');
  fs.mkdirSync(drawableDir, { recursive: true });
  const adminAdaptiveBgXml = `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <gradient
        android:type="radial"
        android:gradientRadius="74%p"
        android:centerX="0.5"
        android:centerY="0.45"
        android:startColor="#280D10"
        android:centerColor="#13090B"
        android:endColor="#09090B" />
</shape>
`;
  fs.writeFileSync(path.join(drawableDir, 'admin_ic_launcher_background.xml'), adminAdaptiveBgXml, 'utf8');

  const anydpiDir = path.join(resDir, 'mipmap-anydpi-v26');
  fs.mkdirSync(anydpiDir, { recursive: true });
  const adaptiveIconXml = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@drawable/admin_ic_launcher_background" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
</adaptive-icon>
`;
  fs.writeFileSync(path.join(anydpiDir, 'ic_launcher.xml'), adaptiveIconXml, 'utf8');
  fs.writeFileSync(path.join(anydpiDir, 'ic_launcher_round.xml'), adaptiveIconXml, 'utf8');

  const valuesDir = path.join(resDir, 'values');
  fs.mkdirSync(valuesDir, { recursive: true });
  const bgColorsPath = path.join(valuesDir, 'ic_launcher_background.xml');
  if (fs.existsSync(bgColorsPath)) {
    const bgXml = fs
      .readFileSync(bgColorsPath, 'utf8')
      .replace(/#[0-9a-fA-F]{6,8}/, '#09090B');
    fs.writeFileSync(bgColorsPath, bgXml, 'utf8');
  } else {
    fs.writeFileSync(
      bgColorsPath,
      `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#09090B</color>\n</resources>\n`,
      'utf8'
    );
  }

  // Enforce official Android display label ("Bailen Food Hub Admin") across App Drawer, Home Screen, App Info & Recent Apps
  const stringsPath = path.join(valuesDir, 'strings.xml');
  if (fs.existsSync(stringsPath)) {
    let stringsXml = fs.readFileSync(stringsPath, 'utf8');
    stringsXml = stringsXml.includes('name="app_name"')
      ? stringsXml.replace(
          /(<string name="app_name">)[\s\S]*?(<\/string>)/,
          '$1Bailen Food Hub Admin$2'
        )
      : stringsXml.replace(
          '</resources>',
          '    <string name="app_name">Bailen Food Hub Admin</string>\n</resources>'
        );
    stringsXml = stringsXml.includes('name="title_activity_main"')
      ? stringsXml.replace(
          /(<string name="title_activity_main">)[\s\S]*?(<\/string>)/,
          '$1Bailen Food Hub Admin$2'
        )
      : stringsXml.replace(
          '</resources>',
          '    <string name="title_activity_main">Bailen Food Hub Admin</string>\n</resources>'
        );
    fs.writeFileSync(stringsPath, stringsXml, 'utf8');
  }

  // Copy Admin native splash artwork (pre-padded for Android 12+ circular splash mask safety)
  const drawableNodpiDir = path.join(resDir, 'drawable-nodpi');
  fs.mkdirSync(drawableNodpiDir, { recursive: true });
  const adminSplashIconSrc = path.join(adminResSrc, 'drawable-nodpi', 'admin_splash_icon.png');
  const adminSplashFallback = path.join(rootDir, 'public', 'admin-splash-logo.png');
  if (fs.existsSync(adminSplashIconSrc)) {
    fs.copyFileSync(adminSplashIconSrc, path.join(drawableNodpiDir, 'admin_splash_icon.png'));
  } else if (fs.existsSync(adminSplashFallback)) {
    fs.copyFileSync(adminSplashFallback, path.join(drawableNodpiDir, 'admin_splash_icon.png'));
  }

  const adminLaunchSplashXml = `<?xml version="1.0" encoding="utf-8"?>
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
    <item>
        <shape android:shape="rectangle">
            <gradient
                android:type="radial"
                android:gradientRadius="78%p"
                android:centerX="0.5"
                android:centerY="0.42"
                android:startColor="#210A0C"
                android:centerColor="#0F090A"
                android:endColor="#060608" />
        </shape>
    </item>
    <item
        android:gravity="center"
        android:width="228dp"
        android:height="228dp"
        android:drawable="@drawable/admin_splash_icon" />
</layer-list>
`;
  fs.writeFileSync(path.join(drawableDir, 'admin_launch_splash.xml'), adminLaunchSplashXml, 'utf8');

  console.log('Applied Bailen Food Hub Admin adaptive icons, display labels, and black/gold/red splash resources.');
} else {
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

// 4b. Inject native AppUpdaterPlugin.java for in-app APK download, SHA-256 & signature verification,
// and in-place PackageInstaller updates (preserving user data, settings & Firebase Auth sessions).
const resolvedPkgName =
  appTarget === 'admin'
    ? 'com.buhkarihouse.admin'
    : appTarget === 'rider'
    ? 'com.buhkarihouse.rider'
    : 'com.buhkarihouse.delivery';
const resolvedPkgLeaf =
  appTarget === 'admin' ? 'admin' : appTarget === 'rider' ? 'rider' : 'delivery';
const appUpdaterDir = path.join(
  androidDir,
  'app',
  'src',
  'main',
  'java',
  'com',
  'buhkarihouse',
  resolvedPkgLeaf
);
fs.mkdirSync(appUpdaterDir, { recursive: true });
const appUpdaterPluginPath = path.join(appUpdaterDir, 'AppUpdaterPlugin.java');

const appUpdaterPluginSrc = `package ${resolvedPkgName};

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import androidx.core.content.pm.PackageInfoCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {
    private static final String UPDATES_SUBDIR = "updates";
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final AtomicBoolean cancelRequested = new AtomicBoolean(false);

    @PluginMethod
    public void getInstalledAppInfo(PluginCall call) {
        try {
            Context ctx = getContext();
            PackageManager pm = ctx.getPackageManager();
            String pkgName = ctx.getPackageName();
            PackageInfo pkgInfo = getInstalledPackageInfo(pm, pkgName);

            long versionCode = PackageInfoCompat.getLongVersionCode(pkgInfo);
            String versionName = pkgInfo.versionName != null ? pkgInfo.versionName : "1.0.0";
            String signingCertSha256 = extractCertSha256(pkgInfo);
            boolean canInstall = Build.VERSION.SDK_INT < Build.VERSION_CODES.O || pm.canRequestPackageInstalls();

            JSObject ret = new JSObject();
            ret.put("packageName", pkgName);
            ret.put("versionCode", versionCode);
            ret.put("versionName", versionName);
            ret.put("signingCertSha256", signingCertSha256);
            ret.put("canRequestPackageInstalls", canInstall);
            ret.put("sdkInt", Build.VERSION.SDK_INT);
            call.resolve(ret);
        } catch (Exception ex) {
            call.reject("Unable to read installed app version info: " + ex.getMessage(), ex);
        }
    }

    @PluginMethod
    public void canRequestPackageInstalls(PluginCall call) {
        Context ctx = getContext();
        boolean granted = Build.VERSION.SDK_INT < Build.VERSION_CODES.O
            || ctx.getPackageManager().canRequestPackageInstalls();
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        call.resolve(ret);
    }

    @PluginMethod
    public void openUnknownSourcesSettings(PluginCall call) {
        try {
            Context ctx = getContext();
            Intent intent;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                intent = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + ctx.getPackageName())
                );
            } else {
                intent = new Intent(
                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + ctx.getPackageName())
                );
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Exception ex) {
            try {
                Context ctx = getContext();
                Intent fallback = new Intent(
                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + ctx.getPackageName())
                );
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(fallback);
                JSObject ret = new JSObject();
                ret.put("opened", true);
                call.resolve(ret);
            } catch (Exception fallbackEx) {
                call.reject("Unable to open app install permission settings: " + fallbackEx.getMessage(), fallbackEx);
            }
        }
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        cancelRequested.set(true);
        JSObject ret = new JSObject();
        ret.put("cancelled", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void cleanupOldUpdates(PluginCall call) {
        try {
            File dir = new File(getContext().getCacheDir(), UPDATES_SUBDIR);
            int deleted = 0;
            if (dir.exists() && dir.isDirectory()) {
                File[] files = dir.listFiles();
                if (files != null) {
                    for (File file : files) {
                        if (file.isFile() && file.delete()) {
                            deleted++;
                        }
                    }
                }
            }
            JSObject ret = new JSObject();
            ret.put("deletedCount", deleted);
            call.resolve(ret);
        } catch (Exception ex) {
            call.reject("Failed to clean up cached update files: " + ex.getMessage(), ex);
        }
    }

    @PluginMethod
    public void downloadUpdate(PluginCall call) {
        final String urlStr = call.getString("url", "").trim();
        final String expectedSha256 = normalizeHex(call.getString("expectedSha256", ""));
        final Integer targetVersionCodeObj = call.getInt("versionCode", 0);
        final int targetVersionCode = targetVersionCodeObj != null ? targetVersionCodeObj : 0;
        final String rawFileName = call.getString("fileName", "");

        if (!urlStr.startsWith("https://")) {
            call.reject("Update download URL must use HTTPS.");
            return;
        }

        cancelRequested.set(false);
        executor.execute(() -> {
            HttpURLConnection conn = null;
            File partFile = null;
            try {
                Context ctx = getContext();
                PackageManager pm = ctx.getPackageManager();
                String installedPkg = ctx.getPackageName();
                PackageInfo installedInfo = getInstalledPackageInfo(pm, installedPkg);
                long installedVersionCode = PackageInfoCompat.getLongVersionCode(installedInfo);
                String installedCert = extractCertSha256(installedInfo);

                File updatesDir = new File(ctx.getCacheDir(), UPDATES_SUBDIR);
                if (!updatesDir.exists() && !updatesDir.mkdirs()) {
                    throw new IllegalStateException("Unable to create cache/updates directory.");
                }

                String safeName = sanitizeApkFileName(
                    rawFileName,
                    installedPkg + "-v" + Math.max(targetVersionCode, 1) + ".apk"
                );
                File finalFile = new File(updatesDir, safeName);
                partFile = new File(updatesDir, safeName + ".part");

                // Reuse already-downloaded verified APK if matching version & SHA-256
                if (finalFile.exists() && finalFile.length() > 100 * 1024) {
                    String cachedSha = computeFileSha256(finalFile);
                    if (expectedSha256.isEmpty() || expectedSha256.equals(cachedSha)) {
                        JSObject verifiedCached = verifyArchiveAndBuildResult(
                            pm,
                            installedPkg,
                            installedVersionCode,
                            installedCert,
                            finalFile,
                            cachedSha
                        );
                        emitProgress(100, finalFile.length(), finalFile.length(), "verified");
                        call.resolve(verifiedCached);
                        return;
                    } else {
                        // Stale or mismatched cached file
                        //noinspection ResultOfMethodCallIgnored
                        finalFile.delete();
                    }
                }

                // Delete older APK files in cache/updates before downloading
                File[] existingFiles = updatesDir.listFiles();
                if (existingFiles != null) {
                    for (File f : existingFiles) {
                        if (f.isFile()) {
                            //noinspection ResultOfMethodCallIgnored
                            f.delete();
                        }
                    }
                }

                emitProgress(0, 0, -1, "connecting");
                conn = openUrlFollowingRedirects(urlStr, 6);
                int statusCode = conn.getResponseCode();
                if (statusCode < 200 || statusCode >= 300) {
                    throw new IllegalStateException("Download server returned HTTP " + statusCode);
                }
                String respContentType = conn.getContentType();
                if (respContentType != null && respContentType.toLowerCase(Locale.ROOT).contains("text/html")) {
                    throw new IllegalStateException("INVALID_APK_HTML: Update URL returned a web page instead of an APK file.");
                }

                long totalBytes = conn.getContentLengthLong();
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                long downloaded = 0;
                long lastEmitMs = 0;
                byte[] headerBytes = new byte[4];
                int headerLen = 0;

                try (
                    InputStream in = new BufferedInputStream(conn.getInputStream(), 16384);
                    FileOutputStream out = new FileOutputStream(partFile)
                ) {
                    byte[] buffer = new byte[16384];
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        if (cancelRequested.get()) {
                            throw new IllegalStateException("DOWNLOAD_CANCELLED");
                        }
                        if (headerLen < 4) {
                            int copyCount = Math.min(4 - headerLen, read);
                            System.arraycopy(buffer, 0, headerBytes, headerLen, copyCount);
                            headerLen += copyCount;
                            if (headerLen == 4) {
                                boolean isZipHeader =
                                    headerBytes[0] == 0x50 &&
                                    headerBytes[1] == 0x4b &&
                                    headerBytes[2] == 0x03 &&
                                    headerBytes[3] == 0x04;
                                if (!isZipHeader) {
                                    throw new IllegalStateException("INVALID_APK_FORMAT: Downloaded file is not a valid Android APK package.");
                                }
                            }
                        }
                        out.write(buffer, 0, read);
                        digest.update(buffer, 0, read);
                        downloaded += read;

                        long now = System.currentTimeMillis();
                        if (now - lastEmitMs >= 150) {
                            lastEmitMs = now;
                            int pct = totalBytes > 0
                                ? (int) Math.min(99, Math.max(0, (downloaded * 100L) / totalBytes))
                                : 0;
                            emitProgress(pct, downloaded, totalBytes, "downloading");
                        }
                    }
                    out.flush();
                }

                if (downloaded < 100 * 1024) {
                    throw new IllegalStateException("Downloaded file is too small to be a valid Android APK.");
                }

                String actualSha256 = toHex(digest.digest());
                if (!expectedSha256.isEmpty() && !expectedSha256.equals(actualSha256)) {
                    throw new IllegalStateException(
                        "CHECKSUM_MISMATCH: Downloaded APK integrity check failed."
                    );
                }

                if (finalFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    finalFile.delete();
                }
                if (!partFile.renameTo(finalFile)) {
                    throw new IllegalStateException("Failed to finalize downloaded APK file.");
                }

                emitProgress(100, downloaded, Math.max(totalBytes, downloaded), "verifying");
                JSObject result = verifyArchiveAndBuildResult(
                    pm,
                    installedPkg,
                    installedVersionCode,
                    installedCert,
                    finalFile,
                    actualSha256
                );
                emitProgress(100, downloaded, Math.max(totalBytes, downloaded), "verified");
                call.resolve(result);
            } catch (Exception ex) {
                if (partFile != null && partFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    partFile.delete();
                }
                String msg = ex.getMessage() != null ? ex.getMessage() : "APK download failed";
                call.reject(msg, ex);
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        });
    }

    @PluginMethod
    public void installUpdate(PluginCall call) {
        String filePath = call.getString("filePath", "").trim();
        if (filePath.isEmpty()) {
            call.reject("Missing downloaded APK file path.");
            return;
        }
        File apkFile = new File(filePath);
        if (!apkFile.exists() || !apkFile.isFile()) {
            call.reject("Downloaded APK file no longer exists. Please download the update again.");
            return;
        }

        Context ctx = getContext();
        PackageManager pm = ctx.getPackageManager();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !pm.canRequestPackageInstalls()) {
            JSObject ret = new JSObject();
            ret.put("started", false);
            ret.put("needsPermission", true);
            call.resolve(ret);
            return;
        }

        try {
            Uri apkUri = FileProvider.getUriForFile(
                ctx,
                ctx.getPackageName() + ".fileprovider",
                apkFile
            );
            Intent installIntent = new Intent(Intent.ACTION_VIEW);
            installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
            installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(installIntent);

            JSObject ret = new JSObject();
            ret.put("started", true);
            ret.put("needsPermission", false);
            call.resolve(ret);
        } catch (Exception ex) {
            call.reject("Unable to launch Android package installer: " + ex.getMessage(), ex);
        }
    }

    private void emitProgress(int progress, long bytesDownloaded, long totalBytes, String phase) {
        JSObject data = new JSObject();
        data.put("progress", progress);
        data.put("bytesDownloaded", bytesDownloaded);
        data.put("totalBytes", totalBytes);
        data.put("phase", phase);
        notifyListeners("downloadProgress", data);
    }

    private JSObject verifyArchiveAndBuildResult(
        PackageManager pm,
        String installedPkg,
        long installedVersionCode,
        String installedCert,
        File apkFile,
        String actualSha256
    ) {
        PackageInfo archiveInfo = getArchivePackageInfo(pm, apkFile.getAbsolutePath());
        if (archiveInfo == null || archiveInfo.packageName == null) {
            //noinspection ResultOfMethodCallIgnored
            apkFile.delete();
            throw new IllegalStateException("INVALID_APK: Downloaded file is not a valid Android APK package.");
        }

        if (!installedPkg.equals(archiveInfo.packageName)) {
            //noinspection ResultOfMethodCallIgnored
            apkFile.delete();
            throw new IllegalStateException(
                "PACKAGE_MISMATCH: Update APK belongs to " + archiveInfo.packageName + " instead of " + installedPkg + "."
            );
        }

        long archiveVersionCode = PackageInfoCompat.getLongVersionCode(archiveInfo);
        if (archiveVersionCode < installedVersionCode) {
            //noinspection ResultOfMethodCallIgnored
            apkFile.delete();
            throw new IllegalStateException(
                "DOWNGRADE_BLOCKED: Downloaded APK version (" + archiveVersionCode + ") is older than installed version (" + installedVersionCode + ")."
            );
        }

        String archiveCert = extractCertSha256(archiveInfo);
        boolean signatureMatched = true;
        if (!installedCert.isEmpty() && !archiveCert.isEmpty() && !installedCert.equals(archiveCert)) {
            //noinspection ResultOfMethodCallIgnored
            apkFile.delete();
            throw new IllegalStateException(
                "SIGNATURE_MISMATCH: Update APK was signed with a different certificate. Installing it would fail unless signed with the same keystore."
            );
        }

        JSObject ret = new JSObject();
        ret.put("filePath", apkFile.getAbsolutePath());
        ret.put("fileName", apkFile.getName());
        ret.put("sha256", actualSha256);
        ret.put("bytesDownloaded", apkFile.length());
        ret.put("archiveVersionCode", archiveVersionCode);
        ret.put("archiveVersionName", archiveInfo.versionName != null ? archiveInfo.versionName : "");
        ret.put("signatureMatched", signatureMatched);
        ret.put("signingCertSha256", archiveCert);
        return ret;
    }

    private static HttpURLConnection openUrlFollowingRedirects(String initialUrl, int maxRedirects) throws Exception {
        String currentUrl = initialUrl;
        for (int i = 0; i <= maxRedirects; i++) {
            if (!currentUrl.startsWith("https://")) {
                throw new IllegalStateException("Redirect target must use HTTPS.");
            }
            HttpURLConnection conn = (HttpURLConnection) new URL(currentUrl).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(20000);
            conn.setReadTimeout(45000);
            conn.setRequestProperty("Accept", "application/vnd.android.package-archive, application/octet-stream, */*");
            conn.setRequestProperty("User-Agent", "BailenFoodHub-AndroidUpdater/1.0");
            conn.connect();

            int code = conn.getResponseCode();
            if (
                code == HttpURLConnection.HTTP_MOVED_PERM ||
                code == HttpURLConnection.HTTP_MOVED_TEMP ||
                code == HttpURLConnection.HTTP_SEE_OTHER ||
                code == 307 ||
                code == 308
            ) {
                String location = conn.getHeaderField("Location");
                conn.disconnect();
                if (location == null || location.trim().isEmpty()) {
                    throw new IllegalStateException("HTTP redirect missing Location header.");
                }
                URL next = new URL(new URL(currentUrl), location.trim());
                currentUrl = next.toString();
                continue;
            }
            return conn;
        }
        throw new IllegalStateException("Too many HTTP redirects while downloading APK.");
    }

    @SuppressWarnings("deprecation")
    private static PackageInfo getInstalledPackageInfo(PackageManager pm, String pkgName) throws Exception {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return pm.getPackageInfo(pkgName, PackageManager.GET_SIGNING_CERTIFICATES);
        }
        return pm.getPackageInfo(pkgName, PackageManager.GET_SIGNATURES);
    }

    @SuppressWarnings("deprecation")
    private static PackageInfo getArchivePackageInfo(PackageManager pm, String apkPath) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            PackageInfo info = pm.getPackageArchiveInfo(
                apkPath,
                PackageManager.GET_SIGNING_CERTIFICATES | PackageManager.GET_ACTIVITIES
            );
            if (info != null && info.signingInfo != null) {
                return info;
            }
        }
        return pm.getPackageArchiveInfo(
            apkPath,
            PackageManager.GET_SIGNATURES | PackageManager.GET_ACTIVITIES
        );
    }

    @SuppressWarnings("deprecation")
    private static String extractCertSha256(PackageInfo pkgInfo) {
        if (pkgInfo == null) {
            return "";
        }
        try {
            Signature[] sigs = null;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && pkgInfo.signingInfo != null) {
                SigningInfo signingInfo = pkgInfo.signingInfo;
                sigs = signingInfo.hasMultipleSigners()
                    ? signingInfo.getApkContentsSigners()
                    : signingInfo.getSigningCertificateHistory();
            }
            if ((sigs == null || sigs.length == 0) && pkgInfo.signatures != null) {
                sigs = pkgInfo.signatures;
            }
            if (sigs == null || sigs.length == 0) {
                return "";
            }
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            return toHex(md.digest(sigs[0].toByteArray()));
        } catch (Exception ignored) {
            return "";
        }
    }

    private static String computeFileSha256(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new BufferedInputStream(new FileInputStream(file), 16384)) {
            byte[] buffer = new byte[16384];
            int read;
            while ((read = in.read(buffer)) != -1) {
                digest.update(buffer, 0, read);
            }
        }
        return toHex(digest.digest());
    }

    private static String sanitizeApkFileName(String raw, String fallback) {
        String base = raw != null ? raw.trim().replaceAll("[^a-zA-Z0-9._-]", "_") : "";
        if (base.isEmpty()) {
            base = fallback;
        }
        if (!base.toLowerCase(Locale.ROOT).endsWith(".apk")) {
            base = base + ".apk";
        }
        return base;
    }

    private static String normalizeHex(String raw) {
        if (raw == null) {
            return "";
        }
        return raw.replaceAll("[^0-9a-fA-F]", "").toLowerCase(Locale.ROOT);
    }

    private static String toHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.ROOT, "%02x", b & 0xff));
        }
        return sb.toString();
    }
}
`;

fs.writeFileSync(appUpdaterPluginPath, appUpdaterPluginSrc, 'utf8');
console.log(`Generated native AppUpdaterPlugin.java (${resolvedPkgName}) for automatic APK updates.`);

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

    const taskDescLabel =
      appTarget === 'admin' ? 'Bailen Food Hub Admin' : 'Bailen Food Hub Rider';
    const taskDescBgColor = appTarget === 'admin' ? '#060608' : '#141416';
    const targetTaskDescImport = 'import android.app.ActivityManager;\n';
    const targetTaskDescCall = '\n        applyTargetTaskDescription();';
    const targetTaskDescMethod = `
    @SuppressWarnings("deprecation")
    private void applyTargetTaskDescription() {
        int taskColor = Color.parseColor("${taskDescBgColor}");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            setTaskDescription(
                new ActivityManager.TaskDescription("${taskDescLabel}", R.mipmap.ic_launcher, taskColor)
            );
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            setTaskDescription(
                new ActivityManager.TaskDescription("${taskDescLabel}", null, taskColor)
            );
        }
    }
`;

    const mainActivitySrc = `package ${targetPkgName};

${adminChannelImports}${targetTaskDescImport}import android.graphics.Color;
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
        registerPlugin(AppUpdaterPlugin.class);
        super.onCreate(savedInstanceState);${adminChannelCall}${targetTaskDescCall}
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
    }${adminChannelMethod}${targetTaskDescMethod}}
`;
    fs.writeFileSync(targetMainActivityPath, mainActivitySrc, 'utf8');
    console.log(
      `Configured ${targetLabel} MainActivity.java (${targetPkgName}) with AppUpdaterPlugin, native Android WindowInsets, and status/navigation bar handling.`
    );
  } else {
    console.warn(`${targetLabel} MainActivity.java not found at expected path:`, targetMainActivityPath);
  }

  // Match cold-launch Android theme status/navigation bars and Rider/Admin launch splash
  const stylesPath = path.join(resDir, 'values', 'styles.xml');
  if (fs.existsSync(stylesPath)) {
    const splashBgColor = appTarget === 'admin' ? '#060608' : '#070709';
    const launchDrawable =
      appTarget === 'admin' ? '@drawable/admin_launch_splash' : '@drawable/rider_launch_splash';
    const splashIconDrawable =
      appTarget === 'admin' ? '@drawable/admin_splash_icon' : '@drawable/rider_splash_icon';
    const iconBgColor = appTarget === 'admin' ? '#120A0C' : '#140B0D';

    let stylesXml = fs.readFileSync(stylesPath, 'utf8');
    if (!stylesXml.includes('android:statusBarColor')) {
      stylesXml = stylesXml.replace(
        /<style name="AppTheme\.NoActionBar"[^>]*>/,
        (match) =>
          `${match}
        <item name="android:statusBarColor">#141416</item>
        <item name="android:navigationBarColor">#141416</item>
        <item name="android:windowLightStatusBar">false</item>
        <item name="android:windowBackground">${splashBgColor}</item>`
      );
    }

    const usesCoreSplash = stylesXml.includes('Theme.SplashScreen');
    const targetLaunchStyle = usesCoreSplash
      ? `<style name="AppTheme.NoActionBarLaunch" parent="Theme.SplashScreen">
        <item name="android:background">${launchDrawable}</item>
        <item name="android:windowBackground">${launchDrawable}</item>
        <item name="windowSplashScreenBackground">${splashBgColor}</item>
        <item name="windowSplashScreenAnimatedIcon">${splashIconDrawable}</item>
        <item name="postSplashScreenTheme">@style/AppTheme.NoActionBar</item>
        <item name="android:statusBarColor">${splashBgColor}</item>
        <item name="android:navigationBarColor">${splashBgColor}</item>
        <item name="android:windowLightStatusBar">false</item>
    </style>`
      : `<style name="AppTheme.NoActionBarLaunch" parent="AppTheme.NoActionBar">
        <item name="android:background">${launchDrawable}</item>
        <item name="android:windowBackground">${launchDrawable}</item>
        <item name="android:statusBarColor">${splashBgColor}</item>
        <item name="android:navigationBarColor">${splashBgColor}</item>
        <item name="android:windowLightStatusBar">false</item>
    </style>`;

    if (/<style name="AppTheme\.NoActionBarLaunch"[\s\S]*?<\/style>/.test(stylesXml)) {
      stylesXml = stylesXml.replace(
        /<style name="AppTheme\.NoActionBarLaunch"[\s\S]*?<\/style>/,
        targetLaunchStyle
      );
    } else {
      stylesXml = stylesXml.replace('</resources>', `    ${targetLaunchStyle}\n</resources>`);
    }

    // Android 12+ (API 31+) native cold-launch SplashScreen API attributes
    const v31Dir = path.join(resDir, 'values-v31');
    fs.mkdirSync(v31Dir, { recursive: true });
    const v31Parent = usesCoreSplash ? 'Theme.SplashScreen' : 'AppTheme.NoActionBar';
    const v31CoreItems = usesCoreSplash
      ? `\n        <item name="windowSplashScreenBackground">${splashBgColor}</item>\n        <item name="windowSplashScreenAnimatedIcon">${splashIconDrawable}</item>\n        <item name="postSplashScreenTheme">@style/AppTheme.NoActionBar</item>`
      : '';
    const v31StylesXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="AppTheme.NoActionBarLaunch" parent="${v31Parent}">${v31CoreItems}
        <item name="android:windowSplashScreenBackground">${splashBgColor}</item>
        <item name="android:windowSplashScreenAnimatedIcon">${splashIconDrawable}</item>
        <item name="android:windowSplashScreenIconBackgroundColor">${iconBgColor}</item>
        <item name="android:windowBackground">${launchDrawable}</item>
        <item name="android:statusBarColor">${splashBgColor}</item>
        <item name="android:navigationBarColor">${splashBgColor}</item>
        <item name="android:windowLightStatusBar">false</item>
    </style>
</resources>
`;
    fs.writeFileSync(path.join(v31Dir, 'styles.xml'), v31StylesXml, 'utf8');

    fs.writeFileSync(stylesPath, stylesXml, 'utf8');
    console.log(
      `Updated ${targetLabel} Android styles.xml with dark #141416 status and navigation bar theme + ${targetLabel} launch splash.`
    );
  }
}

// 6. Customer APK: Create the high-importance "buhkari_updates" Android notification channel
// and register AppUpdaterPlugin natively on launch.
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
        registerPlugin(AppUpdaterPlugin.class);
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
      'Configured Customer MainActivity.java (com.buhkarihouse.delivery) with AppUpdaterPlugin and native buhkari_updates notification channel.'
    );
  } else {
    console.warn('Customer MainActivity.java not found at expected path:', customerMainActivityPath);
  }
}
