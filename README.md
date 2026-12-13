# 轻看 LiteView（Android APK 源码）

五个独立入口、无需账号的轻量视频应用（仅播放可公开访问的内容）：

| 入口 | 风格 | 数据来源（电脑网页版） |
| --- | --- | --- |
| 短视频 | 抖音/TikTok App 构式：竖屏上下滑、双击点赞、关注/推荐、发现、完整搜索（综合/视频/用户/话题/筛选/联想）、创作者主页、收藏 | `tiktok.com` 电脑网页版（`/api/search/*`、`/embed/tag/*`、`/embed/v2/*`、`/embed/@用户`、`/foryou`） |
| 长视频 | YouTube：首页+兴趣标签、Shorts、订阅、媒体库、搜索建议、评论、相关推荐、频道页 | `youtube.com/results`、`/@频道/videos`、`youtubei/v1/next` |

## 用 GitHub 打包 APK（3 步）

1. 在 GitHub 新建一个仓库，把本文件夹里 **所有文件**（包含隐藏的 `.github` 文件夹）上传 / push 到 `main` 分支。
2. 打开仓库的 **Actions** 页面 → 选择 **Build Android APK** → 等待约 5~8 分钟（也可以手动点 *Run workflow*）。
3. 在运行结果底部的 **Artifacts** 或 **Releases** 资产列表下载：
   - 手机版：`LiteView-debug.apk`（`com.liteview.app`，最稳妥，直接安装） / `LiteView-release-lite.apk`（压缩精简版）；
   - TV 遥控版：`LiteView-TV-debug.apk`（`com.liteview.tv`，支持 Android TV / 电视盒子桌面 Leanback 与遥控器操作） / `LiteView-TV-release-lite.apk`（TV 精简版）。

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
- 本地只保存有固定数量上限的精简偏好 JSON（喜欢类型、点赞/收藏/关注的精简条目），各列表都有数量上限。
- `allowBackup=false`，不产生云备份副本。
- 设置页可看到实时占用，并一键清理。

## 免登录与"记住喜欢类型"

- 首次打开选择喜欢的类型（可跳过），之后随时可改。
- 点赞、收藏、订阅/关注、稍后观看会悄悄提高对应类型的权重；"不感兴趣"会降低权重。
- 推荐流按权重随机选类型，并保留少量"探索"内容，避免越刷越窄。

## 技术说明 / 已知限制

- 本版本为 **国际网络 / 代理直连版**（包名 `com.liteview.app` 与签名配置保持不变）：手机处于海外或代理网络时直接请求 `www.tiktok.com` / `www.youtube.com` 官方电脑网页版，不经过任何第三方中转。
- App 内用 `CapacitorHttp` 发原生请求（带电脑版 Chrome UA），并内置零磁盘缓存的离屏桌面版 WebView 搜索桥接兜底，可直接解析网页版接口与 `ytInitialData` / `__FRONTITY_CONNECT_STATE__` 数据。
- TikTok：数据来自电脑网页版，交互与排版采用 **TikTok App 构式**（含搜索历史、猜你想搜、热搜趋势、实时搜索联想，以及结果页「综合 / 视频 / 用户 / 话题」四栏、双列视频卡片流、排序与发布时间筛选、#话题详情页连刷、粘贴视频链接直达）；评论区为本机内存留言（不落盘）。
- YouTube：播放使用官方嵌入播放器（`youtube-nocookie.com/embed`）；少数禁止嵌入的视频可点"网页打开"。
- 网站改版时解析可能失效：运行 `npm run selftest` 即可定位是哪一个解析器需要调整（代码在 `src/lib/youtube.ts`、`src/lib/tiktok.ts`）。
- 内容版权归各原平台及创作者所有，本项目仅作个人学习与自用。

## 本次功能

- TikTok：清屏按钮隐藏操作层；横屏自动清屏，轻点画面显示。竖屏恢复操作层。
- YouTube：长视频与 Shorts 共用 0.25–4x 倍速，可保存最多 8 个自定义挡位。Android 新版 WebView 支持精确倍速；旧版/浏览器以官方播放器实际支持的挡位为准。
- YouTube 媒体库：内置收藏、稍后观看，可创建最多 12 个自定义列表，支持改名、删除、移出视频。自建列表每个最多 80 条，视频元数据去重。
- 新增抖音、bilibili、快手入口：双列手机卡片、搜索、可选频道、公开流播放、收藏与稍后再看。数据取自桌面网站的公开页面及其网页接口；Android 在 JS 页面中读取公开状态，遇登录/验证码/付费限制时不绕过，可打开原网页。
- 三个平台的播放采用原生内存 Range 转发，独立站点白名单及 Referer；bilibili 支持 H.264/AAC DASH 音画同步。不会下载保存视频。
- 五个平台仅对已收藏/稍后观看/自建列表内的视频保存一条整数秒进度；定时覆盖，播放完清除，移除最后一个列表引用即清除，不追加观看日志。
- 频道栏与兴趣偏好分离：优先使用网站返回的频道；没有公开频道接口时用对应主题的网页搜索。

验证：`npm test` 运行离线解析、URL 安全、列表容量和续播生命周期夹具；`npx tsc --noEmit`、`npm run build` 检查前端。真实网站会有地区、网络和访客访问限制，需要在 Android 设备上验证实际播放。

可选界面冒烟测试：启动 `npm run dev` 后，在具备 Chromium 运行库的环境安装 `@sparticuz/chromium` 和 `playwright-core`，运行 `node scripts/browser-smoke.mjs`。测试阻断外部网络，只验证入口、列表、返回和 TikTok 清屏/旋转，不代表真实网站播放验证。

## 启动与连接优化

- 启动直接显示五入口首页，不再强制选择兴趣；在设置的「我喜欢的类型」中自行添加。
- 约 850ms 的轻量开屏动效，与后台预热并行；入口卡片和底部弹层采用玻璃效果，旧 WebView 使用不透明背景回退，并尊重减少动态效果的系统设置。
- YouTube 首屏只等待一个搜索批次，避免被多个慢查询拖住；增加播放域名预连接。
- 国内入口直接复用信息流中的公开视频地址；已解析地址仅在内存缓存 90 秒、最多 24 条，清缓存时一起清除。失败时自动刷新一次，不把临时播放地址写入收藏。
- 国内推荐首屏同时读取公开网页接口和桌面页面，先获得可用内容就展示。没有可用公开内容时仍提示重试，不绕过平台访问限制。
- 实际网络提速幅度需设备实测，以上测试不代表跨地区连通性保证。

## 抖音 / 快手 TikTok 化重构与完整搜索

- 抖音与快手采用与 TikTok 一致的格式与界面结构：底部 5 栏导航（首页 / 发现 / + / 收藏 / 我）、顶部「关注 / 推荐 / 频道▾」+ 搜索按钮。
- 竖屏沉浸播放支持双击点赞、长按临时倍速、0.25x–4.0x 自定义倍速、底部可拖拽进度条、清屏模式（横屏自动清屏）、右侧互动栏、点击 `@作者` 进入创作者主页、点击 `#话题` 进入话题连刷页。
- 完整搜索体验：搜索历史、猜你想搜、热搜趋势、实时联想补全（支持 `@用户`、`#话题`、完整视频链接直达）、结果页四栏（综合 / 视频 / 用户 / 话题）、双列卡片关键词高亮、排序与发布时间筛选。

## 轻看 TV（适配安卓 6.0 小米电视 · 遥控器大屏版）

- 原生 Android 6.0 (API 23) 与小米电视适配（`TV_MODE=1` / `npm run build:tv`）：
  - `minSdkVersion=22`，独立包名 `com.liteview.tv`，横屏锁定、`LEANBACK_LAUNCHER`、`tv_banner.xml` 与硬件加速；
  - `MainActivity.java` 将小米遥控器 `DPAD_CENTER` 同步映射为标准 `ENTER`，并转发菜单键与媒体键，同时覆写 `onBackPressed()` 优先返回前端层栈；
  - `VlessProxy.java` 针对 Android 6 兼容 TLSv1.2、Conscrypt 反射 SNI/ALPN（避免 API 29 `setApplicationProtocols` 崩溃）及旧版 WebView 系统代理同步（支持 `ProxyController` 不可用时的 `ProxyChangeListener` 回退）；
  - 构建链路（`vite.config.ts` + `scripts/android6-compat.ts` + `src/tv/android6-polyfills.ts`）自动将 TV 打包产物降级为标准 `<script>` IIFE (ES2015) 并展开 Tailwind v4 `@layer` / `oklch` / `color-mix` / 逻辑属性，确保旧版系统 WebView（Chromium 44+）正常渲染与运行。
- 全方向键空间焦点导航（`src/tv/focus.ts`）：D-pad 上下左右、OK 确认、返回键层栈退出，高亮焦点框适配 3 米大屏观看。
- TV 全平台覆盖：左侧栏一键切换 YouTube、TikTok、抖音、快手、bilibili、全网搜索（内置遥控小键盘 + 热搜一键直达）与我的片库；短视频采用 16:9 氛围背景大屏播放，长视频支持遥控 OSD 进度/倍速/相关推荐切集。
- **应用内轻量 VLESS 代理与扫码推送订阅**：
  - 纯 Java 应用内代理内核（`native/VlessProxy.java`），无需 Root、无需弹出系统 VPN 授权，支持 VLESS v0（`TCP` / `WebSocket` + `TLS` / `None`），自动通过 WebView `ProxyController` 与原生 `HttpURLConnection` 代理生效（全站页面、搜索与视频流均走代理）。
  - **扫码推送订阅链接**：打开 TV 端「VLESS 代理 / 扫码推订阅」即启动局域网 HTTP 接收端并生成离线二维码，同一 Wi-Fi 下手机扫码打开自带极简网页，粘贴订阅链接（支持明文 `vless://`、Base64 与 Clash YAML `type: vless`）或单条节点即可一键推送到电视，支持节点测速与一键切换。
- 手机版首页右上角提供「TV 版」切换入口（或访问 `?tv=1`），可在大屏设备或电脑端直接体验遥控器模式。
- 去除 `DesktopApp.tsx` 中陈旧的抖音/快手分支逻辑，`DesktopApp.tsx` 专注处理 bilibili 横屏桌面入口。

## 全入口连接等待优化（第二轮）

- 移除启动首页对 TikTok 三个创作者的后台抢跑；仅进入 TikTok 时预热一个，首批请求两个创作者，后续只预取一个相邻视频，给前台播放让出带宽。
- TikTok 安卓中转有候选直链时立即尝试，不再因缺少访客 Cookie 强制先解析桌面整页。首次响应头等待与后续视频读取分离：5 秒响应头等待、20 秒读取容错，保留失效后重取机制。
- 国内入口列表缓存最多 12 组、45 秒；YouTube 搜索结果缓存最多 16 组、60 秒，并合并相同搜索的并发请求。缓存只在内存，清理缓存一起释放，不保存到磁盘。
- bilibili MP4 / DASH 格式请求并行，先返回可用格式即开始播放；避免格式间串行等待。抖音默认从 www.douyin.com 桌面首页获取内容。
- 新增缓存容量、LRU 淘汰、过期与清空测试。未测量真实设备上的网络延迟，不承诺固定秒开或提速比例。
