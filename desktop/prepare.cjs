// 构建时下载内核，不让境内用户首次运行还需要访问 GitHub。
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const extract = require("extract-zip");
const { download, assetName, XRAY_VERSION } = require("./proxy");

(async () => {
  const root = __dirname;
  const web = path.join(root, "..", "dist");
  if (!fs.existsSync(path.join(web, "index.html"))) throw new Error("请先在仓库根目录执行 npm run build");
  fs.cpSync(web, path.join(root, "dist"), { recursive: true });
  const dir = path.join(root, "resources", "xray");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const zip = path.join(root, "resources", "xray.zip");
  const name = `${assetName()}.zip`;
  const headers = { "User-Agent": "LiteView-build" };
  if (process.env.GH_TOKEN) headers.Authorization = `Bearer ${process.env.GH_TOKEN}`;
  const metadata = await fetch(`https://api.github.com/repos/XTLS/Xray-core/releases/tags/${XRAY_VERSION}`, {
    headers, signal: AbortSignal.timeout(60000),
  });
  if (!metadata.ok) throw new Error(`获取内核版本失败：HTTP ${metadata.status}`);
  const release = await metadata.json();
  const asset = release.assets.find(item => item.name === name);
  if (!asset) throw new Error(`该版本没有 ${name}`);
  await download(asset.browser_download_url, zip);
  if (asset.digest?.startsWith("sha256:")) {
    const hash = crypto.createHash("sha256").update(fs.readFileSync(zip)).digest("hex");
    if (`sha256:${hash}` !== asset.digest) throw new Error("Xray 下载校验失败");
  } else {
    throw new Error("上游未提供 SHA256 摘要，不能验证下载的内核");
  }
  await extract(zip, { dir, onEntry(entry) {
    if (((entry.externalFileAttributes >>> 16) & 0o170000) === 0o120000) {
      throw new Error("不允许解压符号链接");
    }
  } });
  fs.rmSync(zip);
  // 上游 zip 带有 LICENSE，随内核一起分发。
  for (const file of ["xray", "bin/xray"]) {
    const binary = path.join(dir, file);
    if (fs.existsSync(binary)) fs.chmodSync(binary, 0o755);
  }
  await require("./verify-core.cjs")(dir);
  console.log(`已准备 ${name} (${XRAY_VERSION})`);
})().catch(error => { console.error(error); process.exitCode = 1; });
