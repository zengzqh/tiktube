const { contextBridge, ipcRenderer } = require("electron");

// 把代理能力以 window.liteProxy 暴露给网页端（与安卓端 LiteProxy 插件保持同样的接口）
contextBridge.exposeInMainWorld("liteProxy", {
  setSubscription: (arg) => ipcRenderer.invoke("lite-proxy:setSubscription", arg),
  start: () => ipcRenderer.invoke("lite-proxy:start"),
  stop: () => ipcRenderer.invoke("lite-proxy:stop"),
  getStatus: () => ipcRenderer.invoke("lite-proxy:getStatus"),
  httpGet: (arg) => ipcRenderer.invoke("lite-proxy:httpGet", arg),
  httpPost: (arg) => ipcRenderer.invoke("lite-proxy:httpPost", arg),
});
