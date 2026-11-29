#!/usr/bin/env bash
# 从固定上游版本下载 Android 64 位内核，校验 SHA256 后放入 jniLibs。
set -euo pipefail
XRAY_VERSION="${XRAY_VERSION:-v26.11.9}"
DEST="android/app/src/main/jniLibs"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
AUTH=()
if [ -n "${GH_TOKEN:-}" ]; then
  AUTH=(-H "Authorization: Bearer $GH_TOKEN")
fi
curl --fail-with-body --location --retry 3 --max-time 60 "${AUTH[@]}" \
  "https://api.github.com/repos/XTLS/Xray-core/releases/tags/$XRAY_VERSION" -o "$TMP/release.json"

for abi in arm64-v8a x86_64; do
  case "$abi" in
    arm64-v8a) name="Xray-android-arm64-v8a.zip" ;;
    x86_64) name="Xray-android-amd64.zip" ;;
  esac
  echo "下载 $name ($XRAY_VERSION)"
  curl --fail --location --retry 3 --max-time 180 \
    "https://github.com/XTLS/Xray-core/releases/download/$XRAY_VERSION/$name" -o "$TMP/xray.zip"
  python3 - "$TMP/release.json" "$TMP/xray.zip" "$name" "$DEST/$abi" <<'PY'
import hashlib, json, pathlib, sys, zipfile
metadata, archive, name, dest = sys.argv[1:]
asset = next(a for a in json.load(open(metadata))["assets"] if a["name"] == name)
expected = asset.get("digest", "")
actual = "sha256:" + hashlib.sha256(pathlib.Path(archive).read_bytes()).hexdigest()
if not expected.startswith("sha256:") or expected != actual:
    raise SystemExit("Xray SHA256 校验失败")
with zipfile.ZipFile(archive) as z:
    binaries = [p for p in z.namelist() if pathlib.PurePosixPath(p).name == "xray"]
    if len(binaries) != 1:
        raise SystemExit("压缩包中的 xray 文件不唯一或不存在")
    out = pathlib.Path(dest) / "libxray.so"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(z.read(binaries[0]))
    out.chmod(0o755)
    for p in z.namelist():
        if pathlib.PurePosixPath(p).name.upper() == "LICENSE":
            license_file = pathlib.Path("android/app/src/main/assets/xray/LICENSE")
            license_file.parent.mkdir(parents=True, exist_ok=True)
            license_file.write_bytes(z.read(p))
print(f"已校验并保存 {out}")
PY
done
