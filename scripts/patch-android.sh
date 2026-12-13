#!/usr/bin/env bash
# 在 `npx cap add android` 之后运行：覆盖 MainActivity、关闭备份、开启精简(release)
# 当 TV_MODE=1 时，额外配置 Android TV（Leanback 启动器、横屏、Banner、独立包名 com.liteview.tv）
set -euo pipefail

TV_MODE="${TV_MODE:-0}"

PKG_DIR="android/app/src/main/java/com/liteview/app"
mkdir -p "$PKG_DIR"
cp native/MainActivity.java native/DesktopPages.java native/VlessProxy.java native/TlsCompat.java "$PKG_DIR/"
ASSETS="android/app/src/main/assets"
mkdir -p "$ASSETS"
cp native/youtube-rate.js native/cacerts.pem "$ASSETS/"
npx esbuild src/web/capture.ts --bundle --minify --target=es2015 --outfile="$ASSETS/desktop.js"
echo "✔ MainActivity 已替换（禁用磁盘缓存）"

MANIFEST="android/app/src/main/AndroidManifest.xml"
sed -i 's/android:allowBackup="true"/android:allowBackup="false"/' "$MANIFEST"
if ! grep -q "usesCleartextTraffic" "$MANIFEST"; then
  sed -i 's/<application/<application android:usesCleartextTraffic="true"/' "$MANIFEST"
fi

if [ "$TV_MODE" = "1" ]; then
  DRAWABLE_DIR="android/app/src/main/res/drawable"
  mkdir -p "$DRAWABLE_DIR"
  cp native/tv_banner.xml "$DRAWABLE_DIR/tv_banner.xml"

  if grep -q "screenOrientation" "$MANIFEST"; then
    sed -i 's/android:screenOrientation="[^"]*"/android:screenOrientation="landscape"/' "$MANIFEST"
  else
    sed -i 's/<activity/<activity android:screenOrientation="landscape"/' "$MANIFEST"
  fi
  if ! grep -q "android:banner=" "$MANIFEST"; then
    sed -i 's/<application/<application android:banner="@drawable\/tv_banner"/' "$MANIFEST"
  fi
  if ! grep -q "hardwareAccelerated" "$MANIFEST"; then
    sed -i 's/<application/<application android:hardwareAccelerated="true"/' "$MANIFEST"
  fi
  if ! grep -q "android.intent.category.LEANBACK_LAUNCHER" "$MANIFEST"; then
    sed -i 's/<category android:name="android.intent.category.LAUNCHER" \/>/<category android:name="android.intent.category.LAUNCHER" \/>\n                <category android:name="android.intent.category.LEANBACK_LAUNCHER" \/>/' "$MANIFEST"
  fi
  if ! grep -q "android.permission.ACCESS_NETWORK_STATE" "$MANIFEST"; then
    sed -i 's/<\/manifest>/    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" \/>\n    <uses-permission android:name="android.permission.ACCESS_WIFI_STATE" \/>\n<\/manifest>/' "$MANIFEST"
  fi
  if ! grep -q "android.software.leanback" "$MANIFEST"; then
    sed -i 's/<\/manifest>/    <uses-feature android:name="android.software.leanback" android:required="false" \/>\n    <uses-feature android:name="android.hardware.touchscreen" android:required="false" \/>\n<\/manifest>/' "$MANIFEST"
  fi

  STRINGS="android/app/src/main/res/values/strings.xml"
  if [ -f "$STRINGS" ]; then
    sed -i 's/<string name="app_name">[^<]*<\/string>/<string name="app_name">轻看 TV<\/string>/' "$STRINGS"
    sed -i 's/<string name="title_activity_main">[^<]*<\/string>/<string name="title_activity_main">轻看 TV<\/string>/' "$STRINGS"
    sed -i 's/<string name="custom_url_scheme">[^<]*<\/string>/<string name="custom_url_scheme">com.liteview.tv<\/string>/' "$STRINGS"
  fi
  echo "✔ TV Manifest 与 Banner 已配置（Leanback + 横屏 + 轻看 TV）"
else
  # 允许横屏看长视频，同时不重建 Activity
  if ! grep -q "screenOrientation" "$MANIFEST"; then
    sed -i 's/<activity/<activity android:screenOrientation="fullUser"/' "$MANIFEST"
  fi
fi
echo "✔ Manifest 已调整"

# release 包：开启代码压缩与资源压缩，使用 debug 签名（可直接安装）
GRADLE="android/app/build.gradle"
if [ "$TV_MODE" = "1" ]; then
  sed -i 's/applicationId "[^"]*"/applicationId "com.liteview.tv"/' "$GRADLE"
  echo "✔ TV 包名已设为 com.liteview.tv"
fi
# Compile against the same AndroidX WebKit version that Capacitor uses.
if ! grep -q 'androidx.webkit:webkit:' "$GRADLE"; then
  sed -i '/^dependencies {/a\    implementation "androidx.webkit:webkit:$androidxWebkitVersion"' "$GRADLE"
fi
if grep -q "minifyEnabled false" "$GRADLE"; then
  sed -i 's/minifyEnabled false/minifyEnabled true\n            shrinkResources true\n            signingConfig signingConfigs.debug/' "$GRADLE"
  echo "✔ release 已开启 minify + shrinkResources"
fi

PROGUARD="android/app/proguard-rules.pro"
if [ -f "$PROGUARD" ] && ! grep -q "com.liteview.app" "$PROGUARD"; then
  cat >> "$PROGUARD" << 'EOF'

-keepattributes *Annotation*,JavascriptInterface
-keep class com.liteview.app.MainActivity$* {
    @android.webkit.JavascriptInterface <methods>;
}
-keepclassmembers class com.liteview.app.** {
    @android.webkit.JavascriptInterface <methods>;
}
EOF
  echo "✔ ProGuard 已保留 WebView JS 桥接接口"
fi

# 保证 debug keystore 存在（release 用 debug 签名）
mkdir -p "$HOME/.android"
if [ ! -f "$HOME/.android/debug.keystore" ]; then
  keytool -genkey -v -keystore "$HOME/.android/debug.keystore" -storepass android -alias androiddebugkey \
    -keypass android -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Android Debug,O=Android,C=US"
fi
