// 打包时用刚下载的真实内核检查关键 VLESS 配置，不连接远端节点。
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const { parseSubscription, buildConfig } = require("./proxy");

module.exports = async function verifyCore(dir) {
  const filename = process.platform === "win32" ? "xray.exe" : "xray";
  const candidates = [path.join(dir, filename), path.join(dir, "bin", filename)];
  const binary = candidates.find(file => fs.existsSync(file));
  if (!binary) throw new Error("下载的内核包中没有 xray 可执行文件");
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "liteview-core-check-"));
  try {
    const base = "vless://11111111-2222-4333-8444-555555555555@example.com:443";
    const links = [
      base + "?security=reality&type=tcp&flow=xtls-rprx-vision&sni=example.com&fp=chrome&pbk=" + Buffer.alloc(32, 1).toString("base64url") + "&sid=abcd",
      base + "?security=tls&type=ws&host=example.com&path=%2Fvideo",
      base + "?security=tls&type=grpc&serviceName=video",
    ];
    for (const link of links) {
      const [node] = await parseSubscription(link);
      const config = path.join(temp, "config.json");
      fs.writeFileSync(config, JSON.stringify(buildConfig(node)), { mode: 0o600 });
      execFileSync(binary, ["run", "-test", "-c", config], { timeout: 20000, windowsHide: true, stdio: "pipe" });
    }
    console.log("真实 Xray 配置自检通过：VLESS Reality / TLS+WS / TLS+gRPC");
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
};
