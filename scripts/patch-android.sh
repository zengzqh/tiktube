#!/usr/bin/env bash
# 在 `npx cap add android` 之后运行：覆盖 MainActivity、关闭备份、开启精简(release)
set -euo pipefail

PKG_DIR="android/app/src/main/java/com/liteview/app"
mkdir -p "$PKG_DIR"
cp native/MainActivity.java native/DesktopPages.java "$PKG_DIR/"
ASSETS="android/app/src/main/assets"
mkdir -p "$ASSETS"
cp native/youtube-rate.js "$ASSETS/"
npx esbuild src/web/capture.ts --bundle --minify --target=chrome89 --outfile="$ASSETS/desktop.js"
echo "✔ MainActivity 已替换（禁用磁盘缓存）"

MANIFEST="android/app/src/main/AndroidManifest.xml"
sed -i 's/android:allowBackup="true"/android:allowBackup="false"/' "$MANIFEST"
if ! grep -q "usesCleartextTraffic" "$MANIFEST"; then
  sed -i 's/<application/<application android:usesCleartextTraffic="true"/' "$MANIFEST"
fi
# 允许横屏看长视频，同时不重建 Activity
if ! grep -q "screenOrientation" "$MANIFEST"; then
  sed -i 's/<activity/<activity android:screenOrientation="fullUser"/' "$MANIFEST"
fi
echo "✔ Manifest 已调整"

# release 包：开启代码压缩与资源压缩，使用 debug 签名（可直接安装）
GRADLE="android/app/build.gradle"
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
