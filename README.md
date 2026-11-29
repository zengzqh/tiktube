# 轻看 LiteView（Android / Windows / macOS / Linux）

两个独立入口、免登录、不占存储的轻量视频应用：

| 入口 | 风格 | 数据来源（电脑网页版） |
| --- | --- | --- |
| 短视频 | 抖音/TikTok：竖屏上下滑、双击点赞、关注/推荐、发现、搜索、创作者主页、收藏 | `tiktok.com/embed/@用户`、`/foryou`、`/@用户/video/ID` |
| 长视频 | YouTube：首页+兴趣标签、Shorts、订阅、媒体库、搜索建议、评论、相关推荐、频道页 | `youtube.com/results`、`/@频道/videos`、`youtubei/v1/next` |

## 用 GitHub 打包 APK（3 步）

1. 在 GitHub 新建一个仓库，把本文件夹里 **所有文件**（包含隐藏的 `.github` 文件夹）上传 / push 到 `main` 分支。
2. 打开仓库的 **Actions** 页面 → 选择 **Build Android APK** → 等待约 5~8 分钟（也可以手动点 *Run workflow*）。
3. 在运行结果底部的 **Artifacts** 下载：
   - `LiteView-debug-apk`：`app-debug.apk`，最稳妥，直接安装；
   - `LiteView-release-lite-apk`：压缩精简版（体积更小，同样可直接安装）。

> 手机安装时需要允许"安装未知来源应用"。

## 本地调试（可选）

```bash
npm install
npm run dev          # 浏览器预览（受跨域限制，会显示演示数据）
npm run selftest     # 用真实网络检查 YouTube / TikTok 网页解析是否可用
npm run android:prepare   # 生成 android 工程，再用 Android Studio 打开 android/ 构建
```

## "不占存储"是怎么做到的

- 不下载、不缓存任何视频 / 图片：全部在线流式播放。
- 网页抓取结果只放内存（最多 40 条，10 分钟过期）。
- `native/MainActivity.java` 把 WebView 设为 **禁用磁盘缓存**，并在应用切到后台 / 退出时 `clearCache`。
- 内容偏好只保存精简 JSON；启用代理后还会在本机保存订阅和节点配置。安装包内含 Xray 内核，因此体积和原先纯 WebView 版本不同。
- `allowBackup=false`，不产生云备份副本。
- 设置页可看到实时占用，并一键清理。

## 免登录与"记住喜欢类型"

- 首次打开选择喜欢的类型（可跳过），之后随时可改。
- 点赞、收藏、订阅/关注、稍后观看会悄悄提高对应类型的权重；"不感兴趣"会降低权重。
- 推荐流按权重随机选类型，并保留少量"探索"内容，避免越刷越窄。

## 技术说明 / 已知限制

- App 内用 `CapacitorHttp` 发原生请求（带电脑版 Chrome UA），所以没有跨域问题，能直接解析网页里的 `ytInitialData` / `__FRONTITY_CONNECT_STATE__` 等数据。
- TikTok：电脑网页版未登录时没有评论接口与关键词搜索，所以搜索支持"创作者用户名 + 类型"，评论区为本机留言（不保存）。TikTok 点赞数等统计只在 `/foryou`、视频详情页里存在，创作者列表只有播放量。
- YouTube：播放使用官方嵌入播放器（`youtube-nocookie.com/embed`）；少数禁止嵌入的视频可点"网页打开"。
- 网站改版时解析可能失效：运行 `npm run selftest` 即可定位是哪一个解析器需要调整（代码在 `src/lib/youtube.ts`、`src/lib/tiktok.ts`）。
- 内容版权归 YouTube / TikTok 及创作者所有，本项目仅作个人学习与自用。

## 内置网络代理（VLESS）

APK 与电脑版都集成 **Xray-core v26.11.9**，不提供免费节点。需要自行准备可用的订阅或节点；境内能否访问取决于节点、运营商网络及目标网站限制，不能保证所有节点均可用。

### 使用

1. 安装 APK 或电脑版，进入 **设置 → 网络代理（VLESS）**。
2. 粘贴以下任一种内容：
   - 单条 `vless://` 节点（支持 Reality / TLS，TCP、WebSocket、gRPC）。
   - HTTP/HTTPS 订阅地址，响应为纯文本或 Base64 编码的一行一节点链接。
   - 多行节点文本或其 Base64 内容。
3. 开启 **打开应用自动连接**，点击 **连接**。以后每次打开应用会尝试自动连接。
4. **断开连接**只停止本次代理；若不想下次启动重连，同时关闭自动连接。

也兼容常见 VMess、Trojan、Shadowsocks 分享链接；不支持 Clash YAML / sing-box JSON 订阅，也不保证所有新式传输或扩展参数均支持。当前使用订阅中的**第一个有效节点**，未做节点测速或故障自动切换。

> 订阅地址本身无法直连访问时，请先粘贴单条 VLESS 节点。界面“内核已启动”只代表本地代理就绪，不代表节点已通过外网连通性测试。

### 工作范围与隐私

- 仅代理本应用，不建立系统 VPN，也不修改电脑系统代理；应用外浏览器打开的链接不在代理范围内。
- WebView / Electron 会话与原生网页抓取均使用本地 HTTP 代理 `127.0.0.1:10809`；另有本地 SOCKS 端口 `10808`。端口冲突时会提示错误。
- 订阅及节点配置保存在应用本地，没有上传到项目服务器；拉取订阅当然会请求你填入的订阅服务。不要把含订阅令牌、UUID 或密码的截图、日志分享出去。
- 内核随安装包分发，首次运行不需要再从 GitHub 下载。构建时从固定的上游 Release 下载，按其 SHA256 摘要校验。
- Android 要求 **Android 8.0+、arm64-v8a 或 x86_64**，需要支持代理覆盖的 Android System WebView；不包含 32 位 ARM 内核。内核从安装器解压的 `nativeLibraryDir` 执行，兼容 Android 10+ 的可执行文件限制。
- 上游许可证随内核分发；Xray 源码及许可证见 https://github.com/XTLS/Xray-core/tree/v26.11.9 。

## 电脑版构建

`desktop/` 为 Electron 工程，与 APK 共用网页界面。

### 本地构建（Node.js 22+）

在要发布的目标操作系统上执行：

```bash
# 仓库根目录
npm ci
npm run build

cd desktop
npm ci
npm test
npm run dist     # 自动复制网页产物、下载并校验对应架构内核，用真实内核检查 VLESS 配置后打包
```

输出在 `desktop/release/`：

| 平台 | 产物 |
| --- | --- |
| Windows | 免安装便携版 `.exe` |
| macOS | `.dmg` / `.zip` |
| Linux | `.AppImage` |

默认构建当前机器架构，不支持单纯给 electron-builder 加 `--arch` 来跨架构打包（内核也需要匹配）。构建过程需要访问 npm 与 GitHub Releases；Linux 打包依赖系统构建工具，macOS 打包需要在 Mac 上运行。

只运行源码：先完成根目录网页构建，再在 `desktop/` 执行 `npm run prepare:app && npm start`。如需离线调试，也可以把可信的 `xray` / `xray.exe` 放到 Electron `userData/xray/` 中。

### GitHub Actions

推送当前分支后，或手动运行以下工作流：

- **Build Android APK**：生成 `LiteView-debug-apk` 和 `LiteView-release-lite-apk`。
- **Build PC (Desktop) App**：在 Windows、macOS、Linux runner 上分别构建，到该次运行底部 **Artifacts** 下载。

Android release 当前使用测试用 debug 签名，不是正式发行签名；CI 每次可能生成不同测试密钥，升级安装时可能需要先卸载旧版本（会清除本地数据）。桌面包也尚未配置代码签名 / macOS 公证，系统可能显示未验证发布者提示。正式分发前应配置自己的签名和公证流程，不要关闭系统安全保护来安装不可信文件。

### 验证

```bash
npx tsc --noEmit
npm run build
npm --prefix desktop test
```

代理测试覆盖 VLESS Reality / TLS 配置、Base64 订阅、重定向、HTTP 错误、凭据隔离、偏好持久化、离线内核发现和子进程启停 / HTTP 隧道转发（测试替身）。实际境内联网与视频播放仍需使用自己的可用节点，在安装后的 APK / 电脑版验证。
