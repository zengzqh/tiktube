# 轻看 LiteView（Android APK 源码）

两个独立入口、免登录、不占存储的轻量视频应用：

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
- 本地唯一保存的是几 KB 的偏好 JSON（喜欢类型、点赞/收藏/关注的精简条目），各列表都有数量上限。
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
- 内容版权归 YouTube / TikTok 及创作者所有，本项目仅作个人学习与自用。
