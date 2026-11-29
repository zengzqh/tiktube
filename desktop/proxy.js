/**
 * 电脑版代理引擎（Node / Electron 主进程）
 * 职责与安卓端的 ProxyCore 一致：
 *   - 下载并缓存对应平台的 Xray-core 二进制
 *   - 解析订阅（vless/vmess/trojan/ss，单条或订阅地址）
 *   - 生成 Xray 配置，本地监听 HTTP/SOCKS 代理，并把 Electron 会话流量导向它
 *   - 通过本地代理提供原生 HTTP 抓取（绕过浏览器跨域）
 */
const fs = require("fs");
const path = require("path");
const net = require("net");
const http = require("http");
const https = require("https");
const { URL } = require("url");
const { spawn } = require("child_process");
const { HttpsProxyAgent } = require("https-proxy-agent");

const HTTP_PORT = 10809;
const SOCKS_PORT = 10808;
const XRAY_VERSION = process.env.XRAY_VERSION || "v26.11.9";

function proxyRules() {
  return `http=127.0.0.1:${HTTP_PORT};https=127.0.0.1:${HTTP_PORT}`;
}

function assetName() {
  const p = process.platform;
  const a = process.arch;
  if (p === "win32") return a === "arm64" ? "Xray-windows-arm64-v8a" : "Xray-windows-64";
  if (p === "darwin") return a === "arm64" ? "Xray-macos-arm64-v8a" : "Xray-macos-64";
  if (p === "linux") return a === "arm64" ? "Xray-linux-arm64-v8a" : "Xray-linux-64";
  throw new Error("不支持的平台：" + p + "/" + a);
}

async function download(url, dest) {
  const { pipeline } = require("stream/promises");
  const response = await fetch(url, { signal: AbortSignal.timeout(120000) });
  if (!response.ok) throw new Error("下载内核失败：HTTP " + response.status);
  await pipeline(require("stream").Readable.fromWeb(response.body), fs.createWriteStream(dest));
  return dest;
}

function findBin(dir) {
  let found = null;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const fp = path.join(d, e.name);
      if (e.isDirectory()) walk(fp);
      else if (/^xray(\.exe)?$/.test(e.name) && fs.statSync(fp).size > 1e6) found = fp;
    }
  };
  walk(dir);
  return found;
}

// ---------- 订阅解析 ----------
function decode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
function tryB64(s) {
  try {
    const t = s.trim().replace(/-/g, "+").replace(/_/g, "/");
    const buf = Buffer.from(t, "base64");
    return buf.toString("utf8");
  } catch {
    return null;
  }
}

function parseVless(uri) {
  const s = { protocol: "vless" };
  let body = uri.slice("vless://".length);
  const h = body.indexOf("#");
  if (h >= 0) {
    s.name = decode(body.slice(h + 1));
    body = body.slice(0, h);
  }
  let q = body.indexOf("?");
  let query = "";
  if (q >= 0) {
    query = body.slice(q + 1);
    body = body.slice(0, q);
  }
  const at = body.indexOf("@");
  if (at < 0) return null;
  s.id = decode(body.slice(0, at));
  const hp = body.slice(at + 1);
  const c = hp.lastIndexOf(":");
  if (c < 0) return null;
  s.address = hp.slice(0, c).replace(/^\[|\]$/g, "");
  s.port = parseInt(hp.slice(c + 1), 10);
  for (const kv of query.split("&")) {
    const i = kv.indexOf("=");
    if (i < 0) continue;
    const k = kv.slice(0, i);
    const v = decode(kv.slice(i + 1));
    if (k === "security") s.security = v;
    else if (k === "type") s.network = v;
    else if (k === "flow") s.flow = v;
    else if (k === "path") s.path = v;
    else if (k === "host") s.host = v;
    else if (k === "serviceName") s.serviceName = v;
    else if (k === "sni" || k === "peer") s.sni = v;
    else if (k === "fp") s.fp = v;
    else if (k === "pbk") s.pbk = v;
    else if (k === "sid") s.sid = v;
    else if (k === "alpn") s.alpn = v;
  }
  return s;
}
function parseVmess(uri) {
  try {
    const json = tryB64(uri.slice("vmess://".length).trim());
    if (!json) return null;
    const o = JSON.parse(json);
    const s = { protocol: "vmess" };
    s.name = o.ps || "";
    s.address = o.add || "";
    s.port = parseInt(o.port, 10) || 443;
    s.id = o.id || "";
    s.vmessScy = o.scy || "auto";
    s.network = o.net || "tcp";
    s.host = o.host || "";
    s.path = o.path || "";
    s.security = (o.tls || "").toLowerCase() === "tls" ? "tls" : "none";
    if (o.sni) s.sni = o.sni;
    if (s.network === "grpc") s.serviceName = s.path;
    return s;
  } catch {
    return null;
  }
}
function parseTrojan(uri) {
  const s = { protocol: "trojan", security: "tls" };
  let body = uri.slice("trojan://".length);
  const h = body.indexOf("#");
  if (h >= 0) {
    s.name = decode(body.slice(h + 1));
    body = body.slice(0, h);
  }
  let q = body.indexOf("?");
  let query = "";
  if (q >= 0) {
    query = body.slice(q + 1);
    body = body.slice(0, q);
  }
  const at = body.indexOf("@");
  if (at < 0) return null;
  s.id = decode(body.slice(0, at));
  const hp = body.slice(at + 1);
  const c = hp.lastIndexOf(":");
  if (c < 0) return null;
  s.address = hp.slice(0, c).replace(/^\[|\]$/g, "");
  s.port = parseInt(hp.slice(c + 1), 10);
  for (const kv of query.split("&")) {
    const i = kv.indexOf("=");
    if (i < 0) continue;
    const k = kv.slice(0, i);
    const v = decode(kv.slice(i + 1));
    if (k === "sni" || k === "peer") s.sni = v;
    else if (k === "fp") s.fp = v;
    else if (k === "alpn") s.alpn = v;
    else if (k === "type") s.network = v;
    else if (k === "path") s.path = v;
    else if (k === "host") s.host = v;
    else if (k === "serviceName") s.serviceName = v;
  }
  return s;
}
function parseSS(uri) {
  try {
    const s = { protocol: "ss" };
    let body = uri.slice("ss://".length);
    const h = body.indexOf("#");
    if (h >= 0) {
      s.name = decode(body.slice(h + 1));
      body = body.slice(0, h);
    }
    let userinfo, hostport, at = body.indexOf("@");
    if (at >= 0) {
      userinfo = body.slice(0, at);
      hostport = body.slice(at + 1);
    } else {
      const decoded = tryB64(body) || "";
      const split = decoded.lastIndexOf("@");
      if (split < 0) return null;
      userinfo = decoded.slice(0, split);
      hostport = decoded.slice(split + 1);
    }
    if (!userinfo.includes(":") && tryB64(userinfo)) userinfo = tryB64(userinfo);
    const ci = userinfo.indexOf(":");
    if (ci < 0) return null;
    s.ssMethod = userinfo.slice(0, ci);
    s.id = userinfo.slice(ci + 1);
    if (hostport) {
      const c = hostport.lastIndexOf(":");
      if (c < 0) return null;
      s.address = hostport.slice(0, c);
      s.port = parseInt(hostport.slice(c + 1), 10);
    }
    return s;
  } catch {
    return null;
  }
}
function parseLine(line) {
  if (line.startsWith("vless://")) return parseVless(line);
  if (line.startsWith("vmess://")) return parseVmess(line);
  if (line.startsWith("trojan://")) return parseTrojan(line);
  if (line.startsWith("ss://")) return parseSS(line);
  return null;
}
function requestText(url, { method = "GET", headers = {}, body, agent } = {}, redirects = 0) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    if (!["http:", "https:"].includes(target.protocol)) throw new Error("仅支持 HTTP/HTTPS 地址");
    const req = (target.protocol === "https:" ? https : http).request(target, { method, headers, agent }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (redirects >= 5) return reject(new Error("重定向过多"));
        const next = new URL(res.headers.location, target);
        const nextHeaders = { ...headers };
        if (next.origin !== target.origin) {
          for (const key of Object.keys(nextHeaders)) {
            if (/^(authorization|cookie|proxy-authorization)$/i.test(key)) delete nextHeaders[key];
          }
        }
        const toGet = res.statusCode === 303 || ([301, 302].includes(res.statusCode) && method === "POST");
        resolve(requestText(next.href, { method: toGet ? "GET" : method, headers: nextHeaders, body: toGet ? undefined : body, agent }, redirects + 1));
        return;
      }
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        return reject(new Error("HTTP " + res.statusCode));
      }
      let data = "";
      let size = 0;
      res.setEncoding("utf8");
      res.on("data", chunk => {
        size += Buffer.byteLength(chunk);
        if (size > 20 * 1024 * 1024) { res.destroy(new Error("响应超过 20 MB")); return; }
        data += chunk;
      });
      res.on("end", () => resolve(data));
      res.on("error", reject);
    });
    req.setTimeout(30000, () => req.destroy(new Error("网络请求超时")));
    req.on("error", reject);
    req.end(body);
  });
}
function fetchText(url) {
  return requestText(url, { headers: { "User-Agent": "LiteView/1.0" } });
}
async function parseSubscription(input) {
  const out = [];
  if (!input || !input.trim()) return out;
  input = input.trim();
  let content;
  if (input.startsWith("vless://") || input.startsWith("vmess://") || input.startsWith("trojan://") || input.startsWith("ss://")) {
    content = input;
  } else if (/^https?:\/\//i.test(input)) {
    content = await fetchText(input);
  } else {
    content = input;
  }
  const b64 = tryB64(content);
  if (b64 && b64.includes("://")) content = b64;
  for (const line of content.split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    const s = parseLine(t);
    if (s && s.address && Number.isInteger(s.port) && s.port > 0 && s.port <= 65535 && s.id) out.push(s);
  }
  return out;
}

// ---------- 配置生成 ----------
function buildConfig(s) {
  const out = {
    log: { loglevel: "warning" },
    inbounds: [
      {
        tag: "http",
        port: HTTP_PORT,
        listen: "127.0.0.1",
        protocol: "http",
        settings: {},
        sniffing: { enabled: true, destOverride: ["http", "tls"] },
      },
      {
        tag: "socks",
        port: SOCKS_PORT,
        listen: "127.0.0.1",
        protocol: "socks",
        settings: { auth: "noauth", udp: true },
      },
    ],
    outbounds: [outbound(s), { tag: "direct", protocol: "freedom", settings: {} }],
    routing: {
      domainStrategy: "AsIs",
      rules: [
        {
          type: "field",
          ip: ["127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "169.254.0.0/16", "::1/128", "fc00::/7", "fe80::/10"],
          outboundTag: "direct",
        },
        { type: "field", inboundTag: ["http", "socks"], outboundTag: "proxy" },
      ],
    },
  };
  return out;
}
function outbound(s) {
  const o = { tag: "proxy", protocol: s.protocol === "ss" ? "shadowsocks" : s.protocol };
  if (s.protocol === "vless" || s.protocol === "vmess") {
    const user = { id: s.id };
    if (s.protocol === "vless") {
      user.encryption = "none";
      if (["reality", "tls"].includes(s.security) && ["tcp", "raw"].includes(s.network || "tcp") && s.flow) user.flow = s.flow;
    } else {
      user.alterId = 0;
      user.security = s.vmessScy || "auto";
    }
    o.settings = { vnext: [{ address: s.address, port: s.port, users: [user] }] };
  } else if (s.protocol === "trojan") {
    o.settings = { servers: [{ address: s.address, port: s.port, password: s.id }] };
  } else if (s.protocol === "ss") {
    o.settings = { servers: [{ address: s.address, port: s.port, method: s.ssMethod || "aes-256-gcm", password: s.id }] };
  }
  const ss = { network: s.network || "tcp" };
  const sec = s.security || "none";
  if (sec === "reality" || sec === "tls") {
    ss.security = sec;
    const tls = {};
    const serverName = s.sni || s.host || s.address;
    tls.serverName = serverName;
    tls.fingerprint = s.fp || "chrome";
    if (sec === "reality") {
      if (s.pbk) tls.publicKey = s.pbk;
      if (s.sid) tls.shortId = s.sid;
      tls.spiderX = "/";
    }
    if (s.alpn) tls.alpn = s.alpn.split(",").map((x) => x.trim()).filter(Boolean);
    ss[sec === "reality" ? "realitySettings" : "tlsSettings"] = tls;
  } else {
    ss.security = "none";
  }
  if (s.network === "ws") {
    ss.wsSettings = { path: s.path || "/", headers: { Host: s.host || s.address } };
  } else if (s.network === "grpc") {
    ss.grpcSettings = { serviceName: s.serviceName || "", multiMode: false };
  }
  o.streamSettings = ss;
  return o;
}

// ---------- 管理器 ----------
class ProxyManager {
  constructor(userData, bundledDir = path.join(process.resourcesPath || path.join(__dirname, "resources"), "xray")) {
    this.bundledDir = bundledDir;
    this.userData = userData;
    this.xrayDir = path.join(userData, "xray");
    this.configFile = path.join(userData, "proxy.json");
    this.binPath = null;
    this.proc = null;
    this.running = false;
    this.config = { subscription: "", autoConnect: true };
    this._servers = 0;
    this._error = "";
  }
  loadConfig() {
    try {
      if (fs.existsSync(this.configFile)) {
        this.config = Object.assign({ subscription: "", autoConnect: true }, JSON.parse(fs.readFileSync(this.configFile, "utf8")));
      }
    } catch {}
    return this.config;
  }
  saveConfig() {
    try {
      fs.mkdirSync(this.userData, { recursive: true });
      fs.writeFileSync(this.configFile, JSON.stringify(this.config), { mode: 0o600 });
    } catch (error) { throw new Error("保存代理配置失败：" + error.message); }
  }
  setSubscription(sub, autoConnect) {
    this.config.subscription = (sub || "").trim();
    this.config.autoConnect = autoConnect !== false;
    this.saveConfig();
  }
  async ensureBinary() {
    if (this.binPath && fs.existsSync(this.binPath) && fs.statSync(this.binPath).size > 1e6) return this.binPath;
    fs.mkdirSync(this.xrayDir, { recursive: true });
    // 安装包自带内核，境内首次运行无需先访问 GitHub。
    const bundled = this.bundledDir;
    const bin = (fs.existsSync(bundled) && findBin(bundled)) || findBin(this.xrayDir);
    if (!bin) throw new Error("未找到 Xray 内核，请安装完整桌面包；源码运行请先执行 npm run prepare:app");
    this.binPath = bin;
    return bin;
  }
  async start() {
    if (this._starting) return this._starting;
    this._starting = this._start().catch(async error => {
      await this.stop();
      this._error = error.message;
      throw error;
    }).finally(() => { this._starting = null; });
    return this._starting;
  }
  async _start() {
    if (this.running) return this.status();
    this._error = "";
    if (!this.config.subscription) throw new Error("未配置订阅链接");
    const bin = await this.ensureBinary();
    const servers = await parseSubscription(this.config.subscription);
    if (!servers.length) throw new Error("订阅里没有可用的 VLESS / VMess / Trojan / SS 节点");
    this._servers = servers.length;
    const s = servers[0];
    if (await portOpen(HTTP_PORT) || await portOpen(SOCKS_PORT)) throw new Error("本地端口 10808/10809 已被其他程序占用");
    const cfgPath = path.join(this.xrayDir, "config.json");
    fs.writeFileSync(cfgPath, JSON.stringify(buildConfig(s), null, 2), { mode: 0o600 });
    this.proc = spawn(bin, ["run", "-c", cfgPath], { cwd: this.xrayDir, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const proc = this.proc;
    let spawnError;
    proc.on("error", error => { spawnError = error; this._error = error.message; this.running = false; });
    this.proc.stdout.on("data", (d) => {
      const line = d.toString();
      if (/error|failed/i.test(line)) console.warn("[xray]", line.trim());
    });
    this.proc.stderr.on("data", (d) => {
      const line = d.toString();
      if (/error|failed/i.test(line)) console.warn("[xray]", line.trim());
    });
    this.proc.on("exit", (code) => {
      if (this.proc !== proc) return;
      this.running = false;
      if (code && code !== 0) this._error = "Xray 进程退出，节点可能不可用";
    });
    await waitPort("127.0.0.1", HTTP_PORT, 8000);
    if (spawnError || proc.exitCode !== null || proc.killed) throw spawnError || new Error("Xray 进程已退出");
    this.running = true;
    return this.status();
  }
  async stop() {
    const proc = this.proc;
    this.proc = null;
    this.running = false;
    if (proc && proc.exitCode === null) {
      await new Promise(resolve => {
        const timer = setTimeout(() => { proc.kill("SIGKILL"); resolve(); }, 1500);
        proc.once("exit", () => { clearTimeout(timer); resolve(); });
        proc.kill();
      });
    }
  }
  status() {
    return { running: this.running, subscription: this.config.subscription, servers: this._servers, error: this._error };
  }
  async _req(method, url, headers, body) {
    const agent = this.running ? new HttpsProxyAgent(`http://127.0.0.1:${HTTP_PORT}`) : undefined;
    return requestText(url, { method, headers, body: body || undefined, agent });
  }
  httpGet(url, headers) {
    return this._req("GET", url, headers, null);
  }
  httpPost(url, headers, data) {
    return this._req("POST", url, headers, typeof data === "string" ? data : JSON.stringify(data || {}));
  }
}

function portOpen(port) {
  return new Promise(resolve => {
    const sock = net.connect(port, "127.0.0.1");
    let done = false;
    const finish = value => { if (!done) { done = true; sock.destroy(); resolve(value); } };
    sock.setTimeout(300, () => finish(false));
    sock.once("connect", () => finish(true));
    sock.once("error", () => finish(false));
  });
}

function waitPort(host, port, timeoutMs) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      const sock = new net.Socket();
      sock.setTimeout(400);
      sock
        .once("connect", () => {
          sock.destroy();
          resolve(true);
        })
        .once("error", () => {
          sock.destroy();
          if (Date.now() - start > timeoutMs) return reject(new Error("本地代理端口未就绪"));
          setTimeout(tick, 150);
        })
        .once("timeout", () => {
          sock.destroy();
          if (Date.now() - start > timeoutMs) return reject(new Error("本地代理端口未就绪"));
          setTimeout(tick, 150);
        })
        .connect(port, host);
    };
    tick();
  });
}

module.exports = { ProxyManager, HTTP_PORT, SOCKS_PORT, proxyRules, download, assetName, XRAY_VERSION, parseSubscription, buildConfig };

// 仅供单元测试使用（不影响生产逻辑）
if (process.env.LITE_TEST) {
  module.exports._test = { parseVless, parseVmess, parseTrojan, parseSS, parseSubscription, buildConfig, assetName, requestText };
}
