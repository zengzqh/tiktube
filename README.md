# 轻看 LiteView（Android APK 源码）

五个独立入口、无需账号的轻量视频应用（仅播放可公开访问的内容）：

| 入口 | 风格 | 数据来源（电脑网页版） |
| --- | --- | --- |
| 短视频 | 抖音/TikTok App 构式：竖屏上下滑、双击点赞、关注/推荐、发现、完整搜索（综合/视频/用户/话题/筛选/联想）、创作者主页、收藏 | `tiktok.com` 电脑网页版（`/api/search/*`、`/embed/tag/*`、`/embed/v2/*`、`/embed/@用户`、`/foryou`） |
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
