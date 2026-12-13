import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";
import { transformCssForAndroid6, transformJsForAndroid6 } from "./scripts/android6-compat";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isTv = process.env.VITE_TV === "1";

function android6TvCompatPlugin(): Plugin {
  let outDir = "dist";
  return {
    name: "android6-tv-compat",
    apply: "build",
    configResolved(cfg) {
      outDir = cfg.build.outDir || "dist";
    },
    async generateBundle(_opts, bundle) {
      for (const item of Object.values(bundle)) {
        if (item.type === "chunk") {
          item.code = await transformJsForAndroid6(item.code);
        } else if (item.type === "asset" && item.fileName.endsWith(".css")) {
          const css = typeof item.source === "string" ? item.source : Buffer.from(item.source).toString("utf8");
          item.source = transformCssForAndroid6(css);
        }
      }
    },
    closeBundle() {
      const htmlPath = path.resolve(outDir, "index.html");
      if (!fs.existsSync(htmlPath)) return;
      let html = fs.readFileSync(htmlPath, "utf8");
      // Transform final inlined <style>...</style> for Android 6.0 WebView (Chromium 44-66)
      html = html.replace(/<style([^>]*)>([\s\S]*?)<\/style>/gi, (_m, attrs, css) => {
        return `<style${attrs}>${transformCssForAndroid6(css)}</style>`;
      });
      // Replace `<script type="module" ...>` with classic `<script>` moved before `</body>` for Chrome 44-60
      const openMatch = html.match(/<script\b[^>]*\btype="module"[^>]*>/i);
      if (openMatch && openMatch.index !== undefined) {
        const start = openMatch.index;
        const afterOpen = start + openMatch[0].length;
        const closeIdx = html.indexOf("</script>", afterOpen);
        if (closeIdx > afterOpen) {
          const code = html.slice(afterOpen, closeIdx);
          html = html.slice(0, start) + html.slice(closeIdx + "</script>".length);
          const bodyClose = html.lastIndexOf("</body>");
          if (bodyClose !== -1) {
            html = html.slice(0, bodyClose) + `<script>${code}</script>` + html.slice(bodyClose);
          } else {
            html += `<script>${code}</script>`;
          }
          fs.writeFileSync(htmlPath, html, "utf8");
        }
      }
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  server: { host: "0.0.0.0", allowedHosts: [".e2b.app"] },
  build: isTv ? { target: "es2015" } : undefined,
  plugins: [react(), tailwindcss(), ...(isTv ? [android6TvCompatPlugin()] : []), viteSingleFile()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
});
