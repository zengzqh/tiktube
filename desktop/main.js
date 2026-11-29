const { app, BrowserWindow, session, ipcMain } = require("electron");
const path = require("path");
const fs = require("fs");
const { pathToFileURL } = require("url");
const { ProxyManager, proxyRules } = require("./proxy");

let win;
let pm;
let controls = Promise.resolve();

function resolveDist() {
  const inside = path.join(__dirname, "dist", "index.html");
  return fs.existsSync(inside) ? inside : path.join(__dirname, "..", "dist", "index.html");
}

async function applyProxy(running) {
  await session.defaultSession.setProxy(running
    ? { mode: "fixed_servers", proxyRules: proxyRules(), proxyBypassRules: "localhost;127.0.0.1;[::1]" }
    : { mode: "direct" });
  await session.defaultSession.closeAllConnections();
}

function handle(name, action, control = false) {
  ipcMain.handle(`lite-proxy:${name}`, (event, args) => {
    // iframe、外站和弹窗不得取得原生 HTTP / 代理控制能力。
    if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame ||
        event.senderFrame.url.split("#")[0] !== pathToFileURL(resolveDist()).href) {
      throw new Error("不受信任的调用来源");
    }
    if (!control) return action(args);
    const next = controls.then(() => action(args));
    controls = next.catch(() => {});
    return next;
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1100, height: 800, minWidth: 400, minHeight: 600,
    backgroundColor: "#0f0f0f", title: "轻看 LiteView",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.loadFile(resolveDist());
  win.on("closed", () => { win = null; });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => { if (win) { win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    pm = new ProxyManager(app.getPath("userData"), path.join(app.isPackaged ? process.resourcesPath : path.join(__dirname, "resources"), "xray"));
    pm.loadConfig();
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    handle("setSubscription", async (arg) => {
      if (typeof arg?.subscription !== "string" || arg.subscription.length > 2 * 1024 * 1024) throw new Error("订阅格式无效");
      if (pm.config.subscription !== arg.subscription.trim() && pm.running) {
        await pm.stop();
        await applyProxy(false);
      }
      pm.setSubscription(arg.subscription, arg.autoConnect);
      return pm.status();
    }, true);
    handle("start", async () => {
      try {
        await pm.start();
        await applyProxy(true);
        return pm.status();
      } catch (error) {
        await pm.stop();
        await applyProxy(false);
        throw error;
      }
    }, true);
    handle("stop", async () => {
      await pm.stop();
      await applyProxy(false);
      return pm.status();
    }, true);
    handle("getStatus", () => pm.status());
    handle("httpGet", async (arg) => ({ data: await pm.httpGet(arg.url, arg.headers || {}) }));
    handle("httpPost", async (arg) => ({ data: await pm.httpPost(arg.url, arg.headers || {}, arg.data) }));
    // 自动连接统一由网页的 autoStart 驱动，避免与主进程重复启动。
    createWindow();
    app.on("activate", () => { if (!win) createWindow(); });
  });
  app.on("before-quit", () => pm?.stop());
  app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
}
