// 运行：npm run selftest
// 用真实网络请求检查 YouTube / TikTok 网页解析是否仍然可用（网页改版时用它快速定位问题）
import { build } from "esbuild";
import { pathToFileURL } from "url";
import { resolve } from "path";

const out = resolve(".selftest.mjs");
await build({
  entryPoints: ["scripts/selftest.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: out,
  logLevel: "warning",
  banner: { js: "import{createRequire}from'module';const require=createRequire(import.meta.url);" },
});
await import(pathToFileURL(out).href);
