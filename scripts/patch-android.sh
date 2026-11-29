#!/usr/bin/env bash
# 在 `npx cap add android` 之后运行：覆盖/补全原生文件、关闭备份、开启精简(release)、加入依赖
set -euo pipefail

PKG_DIR="android/app/src/main/java/com/liteview/app"
mkdir -p "$PKG_DIR"

# 复制 native/ 下所有 Java（MainActivity + 代理引擎 + 插件）到工程
echo "✔ 复制原生 Java 文件"
for f in native/*.java; do
  cp "$f" "$PKG_DIR/$(basename "$f")"
done

MANIFEST="android/app/src/main/AndroidManifest.xml"
sed -i 's/android:allowBackup="true"/android:allowBackup="false"/' "$MANIFEST"
# 允许横屏看长视频，同时不重建 Activity
if ! grep -q "screenOrientation" "$MANIFEST"; then
  sed -i 's/<activity/<activity android:screenOrientation="fullUser"/' "$MANIFEST"
fi
# 强制提取可执行文件到只读 nativeLibraryDir（Android 10+ 不允许执行 filesDir 文件）
if ! grep -q 'extractNativeLibs' "$MANIFEST"; then
  sed -i 's/<application/<application android:extractNativeLibs="true"/' "$MANIFEST"
fi
echo "✔ Manifest 已调整"

# 加入代理所需的依赖：AndroidX WebKit(ProxyController) 与 OkHttp(走本地代理抓取)
GRADLE="android/app/build.gradle"
if ! grep -q "androidx.webkit:webkit" "$GRADLE"; then
  sed -i 's#^dependencies {#dependencies {\n    implementation "androidx.webkit:webkit:1.9.0"\n    implementation "com.squareup.okhttp3:okhttp:4.12.0"#' "$GRADLE"
  echo "✔ 已加入 webkit / okhttp 依赖"
fi

# Xray 是可执行文件而非 JNI 库：不要 strip，确保安装时解压。
if ! grep -q 'useLegacyPackaging' "$GRADLE"; then
  cat >> "$GRADLE" <<'GRADLE_EOF'
android {
    packagingOptions {
        jniLibs {
            useLegacyPackaging true
            keepDebugSymbols += ['**/libxray.so']
        }
    }
    defaultConfig {
        minSdkVersion 26
        ndk { abiFilters 'arm64-v8a', 'x86_64' }
    }
}
GRADLE_EOF
fi
# R8 不得删除通过注解注册、反射调用的插件。
if ! grep -q 'com.liteview.app.LiteProxyPlugin' android/app/proguard-rules.pro; then
  echo '-keep class com.liteview.app.LiteProxyPlugin { *; }' >> android/app/proguard-rules.pro
fi

# release 包：开启代码压缩与资源压缩，使用 debug 签名（可直接安装）
if grep -q "minifyEnabled false" "$GRADLE"; then
  sed -i 's/minifyEnabled false/minifyEnabled true\n            shrinkResources true\n            signingConfig signingConfigs.debug/' "$GRADLE"
  echo "✔ release 已开启 minify + shrinkResources"
fi

# 保证 debug keystore 存在（release 用 debug 签名）
mkdir -p "$HOME/.android"
if [ ! -f "$HOME/.android/debug.keystore" ]; then
  keytool -genkey -v -keystore "$HOME/.android/debug.keystore" -storepass android -alias androiddebugkey \
    -keypass android -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Android Debug,O=Android,C=US"
fi

echo "✔ 原生工程已就绪"
