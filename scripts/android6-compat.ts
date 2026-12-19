import * as esbuild from "esbuild";
import * as lightningcss from "lightningcss";
import postcss from "postcss";

function parseColorToRgba(raw: string, vars: Map<string, string>): [number, number, number, number] | null {
  let s = raw.trim();
  if (!s) return null;
  if (s === "transparent") return [0, 0, 0, 0];
  if (s === "currentcolor" || s === "currentColor") return [255, 255, 255, 1];

  const varMatch = s.match(/^var\((--[a-zA-Z0-9_-]+)(?:,\s*([^)]+))?\)$/);
  if (varMatch) {
    const resolved = vars.get(varMatch[1]) || varMatch[2];
    return resolved ? parseColorToRgba(resolved, vars) : null;
  }

  if (s.startsWith("#")) {
    const hex = s.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      const a = hex.length === 4 ? parseInt(hex[3] + hex[3], 16) / 255 : 1;
      return [r, g, b, a];
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
      return [r, g, b, a];
    }
  }

  const rgbMatch = s.match(/^rgba?\(\s*([^)]+)\s*\)$/i);
  if (rgbMatch) {
    const body = rgbMatch[1].replace(/\s*\/\s*/, " ");
    const parts = body.includes(",") ? body.split(",").map((x) => x.trim()) : body.split(/\s+/);
    if (parts.length >= 3) {
      const r = parseFloat(parts[0]);
      const g = parseFloat(parts[1]);
      const b = parseFloat(parts[2]);
      let a = 1;
      if (parts[3] !== undefined) {
        a = parts[3].endsWith("%") ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]);
      }
      if ([r, g, b, a].every((n) => Number.isFinite(n))) return [r, g, b, a];
    }
  }

  if (s.startsWith("color-mix(")) {
    const resolved = resolveColorMix(s, vars);
    if (resolved !== s) return parseColorToRgba(resolved, vars);
  }
  return null;
}

function splitTopLevelCommas(str: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === "," && depth === 0) {
      out.push(str.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(str.slice(start).trim());
  return out;
}

function splitCssSpace(str: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    if (/\s/.test(ch) && depth === 0) {
      if (cur) { out.push(cur); cur = ""; }
    } else {
      cur += ch;
    }
  }
  if (cur) out.push(cur);
  return out;
}

function resolveSingleColorMix(inner: string, vars: Map<string, string>): string | null {
  const args = splitTopLevelCommas(inner);
  if (args.length < 3) return null;
  const parsePart = (part: string): { rgba: [number, number, number, number]; pct?: number } | null => {
    const m = part.trim().match(/^(.*?)\s*([\d.]+)%$/) || [part.trim(), part.trim(), undefined];
    const colorExpr = (m[1] || "").trim();
    const rgba = parseColorToRgba(colorExpr, vars);
    if (!rgba) return null;
    return { rgba, pct: m[2] !== undefined ? parseFloat(m[2]) / 100 : undefined };
  };
  const p1 = parsePart(args[1]);
  const p2 = parsePart(args[2]);
  if (!p1 || !p2) return null;

  const w1 = p1.pct ?? (p2.pct !== undefined ? 1 - p2.pct : 0.5);
  const w2 = p2.pct ?? (p1.pct !== undefined ? 1 - p1.pct : 0.5);
  const sum = w1 + w2;
  if (sum <= 0) return "transparent";

  // Shortcut for mixing with transparent (99% of Tailwind v4 opacity utilities)
  if (p2.rgba[3] === 0) {
    const [r, g, b, a] = p1.rgba;
    const alpha = Math.max(0, Math.min(1, a * w1));
    return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${Number(alpha.toFixed(4))})`;
  }
  if (p1.rgba[3] === 0) {
    const [r, g, b, a] = p2.rgba;
    const alpha = Math.max(0, Math.min(1, a * w2));
    return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${Number(alpha.toFixed(4))})`;
  }

  const aOut = Math.max(0, Math.min(1, (p1.rgba[3] * w1 + p2.rgba[3] * w2) / sum));
  const rOut = Math.round((p1.rgba[0] * w1 + p2.rgba[0] * w2) / sum);
  const gOut = Math.round((p1.rgba[1] * w1 + p2.rgba[1] * w2) / sum);
  const bOut = Math.round((p1.rgba[2] * w1 + p2.rgba[2] * w2) / sum);
  return `rgba(${rOut}, ${gOut}, ${bOut}, ${Number(aOut.toFixed(4))})`;
}

export function resolveColorMix(value: string, vars: Map<string, string>): string {
  let out = value;
  let guard = 0;
  while (out.includes("color-mix(") && guard++ < 8) {
    const idx = out.lastIndexOf("color-mix(");
    let depth = 0;
    let end = -1;
    for (let i = idx + "color-mix(".length; i < out.length; i++) {
      if (out[i] === "(") depth++;
      else if (out[i] === ")") {
        if (depth === 0) { end = i; break; }
        depth--;
      }
    }
    if (end < 0) break;
    const inner = out.slice(idx + "color-mix(".length, end);
    const replaced = resolveSingleColorMix(inner, vars);
    if (!replaced) break;
    out = out.slice(0, idx) + replaced + out.slice(end + 1);
  }
  return out;
}

function unwrapBalancedPseudo(sel: string, pseudo: string): string {
  let out = sel;
  const token = `:${pseudo}(`;
  let guard = 0;
  while (out.includes(token) && guard++ < 16) {
    const idx = out.indexOf(token);
    let depth = 0;
    let end = -1;
    for (let i = idx + token.length; i < out.length; i++) {
      if (out[i] === "(") depth++;
      else if (out[i] === ")") {
        if (depth === 0) { end = i; break; }
        depth--;
      }
    }
    if (end < 0) break;
    const inner = out.slice(idx + token.length, end);
    const before = out.slice(0, idx);
    const after = out.slice(end + 1);
    // Attach prefix (e.g. `input`) to comma-separated inner parts when needed
    const prefixMatch = before.match(/([a-zA-Z0-9_.*[\]=-]+)$/);
    if (prefixMatch && inner.includes(",")) {
      const prefix = prefixMatch[1];
      const base = before.slice(0, before.length - prefix.length);
      const expanded = splitTopLevelCommas(inner).map((p) => `${prefix}${p}`).join(",");
      out = base + expanded + after;
    } else {
      out = before + inner + after;
    }
  }
  return out;
}

function simplifySelector(sel: string): string {
  let s = sel;
  s = s.replace(/:is\(:where\(\.group\):active \*\)/g, "");
  s = unwrapBalancedPseudo(s, "where");
  s = unwrapBalancedPseudo(s, "is");
  return s;
}

export function transformCssForAndroid6(rawCss: string): string {
  // 1) Convert oklch(...) colors to hex/rgb via lightningcss targeting Chrome 44
  const firstPass = lightningcss.transform({
    filename: "android6-pass1.css",
    code: Buffer.from(rawCss),
    targets: { chrome: 44 << 16 },
    minify: false,
  }).code.toString();

  const root = postcss.parse(firstPass);
  const vars = new Map<string, string>();
  vars.set("--color-white", "#ffffff");
  vars.set("--color-black", "#000000");

  // 2) Unwrap @layer & strip @property / modern-only @supports color(lab/oklch/oklab) blocks
  root.walkAtRules((at) => {
    if (at.name === "property") {
      at.remove();
      return;
    }
    if (at.name === "supports" && /color:\s*(?:lab|oklch|oklab)\(/i.test(at.params)) {
      at.remove();
      return;
    }
    if (at.name === "layer") {
      if (!at.nodes || at.nodes.length === 0) {
        at.remove();
      } else {
        at.replaceWith(at.nodes);
      }
    }
  });

  // Collect custom properties from top-level :root / :host
  root.walkRules((rule) => {
    if (rule.selector.includes(":root") || rule.selector.includes(":host")) {
      rule.walkDecls((decl) => {
        if (decl.prop.startsWith("--")) {
          vars.set(decl.prop, decl.value.trim());
        }
      });
    }
  });

  const resolveCssVars = (val: string): string => {
    let out = val;
    for (let pass = 0; pass < 4 && out.includes("var("); pass++) {
      let changed = false;
      let next = "";
      let i = 0;
      while (i < out.length) {
        if (out.startsWith("var(", i)) {
          let depth = 0;
          let end = -1;
          for (let j = i + 4; j < out.length; j++) {
            if (out[j] === "(") depth++;
            else if (out[j] === ")") {
              if (depth === 0) { end = j; break; }
              depth--;
            }
          }
          if (end > 0) {
            const inner = out.slice(i + 4, end).trim();
            const comma = splitTopLevelCommas(inner);
            const name = comma[0];
            const fallback = comma.length > 1 ? comma.slice(1).join(",") : undefined;
            const resolved = vars.get(name) ?? fallback;
            if (resolved !== undefined && resolved !== "") {
              next += resolved;
              i = end + 1;
              changed = true;
              continue;
            }
          }
        }
        next += out[i++];
      }
      out = next;
      if (!changed) break;
    }
    // Simplify Tailwind v4 spacing math like calc(0.25rem * 4) -> 1rem
    out = out.replace(/calc\(\s*(-?[\d.]+)(rem|px|em|%)\s*\*\s*(-?[\d.]+)\s*\)/g, (_, a, unit, b) => {
      const n = Number((parseFloat(a) * parseFloat(b)).toFixed(4));
      return `${n}${unit}`;
    });
    out = out.replace(/calc\(\s*(-?[\d.]+)\s*\*\s*(-?[\d.]+)(rem|px|em|%)\s*\)/g, (_, a, b, unit) => {
      const n = Number((parseFloat(a) * parseFloat(b)).toFixed(4));
      return `${n}${unit}`;
    });
    return out;
  };

  // 3) Rewrite modern CSS selectors, color-mix, var(--*), and logical properties
  root.walkRules((rule) => {
    rule.selector = simplifySelector(rule.selector);
  });

  root.walkDecls((decl) => {
    if (decl.prop === "--tw-gradient-position") {
      decl.value = decl.value.replace(/\s+in\s+(?:oklab|oklch|lab|lch|srgb|hsl)\b/gi, "");
    }
    if (decl.prop.startsWith("--") && !decl.prop.startsWith("--tw-")) return;
    if (decl.value.includes("color-mix(")) {
      decl.value = resolveColorMix(decl.value, vars);
    }
    if (decl.value.includes("var(")) {
      decl.value = resolveCssVars(decl.value);
    }
    if (decl.value.includes("color-mix(")) {
      decl.value = resolveColorMix(decl.value, vars);
    }
    if (decl.value.includes("env(")) {
      decl.value = decl.value.replace(/env\(\s*[^,)]+(?:,\s*([^)]+))?\)/g, (_, fb) => fb || "0px");
    }
    if (decl.prop.startsWith("--")) return;

    const p = decl.prop;
    const v = decl.value;
    if (p === "inset") {
      const parts = splitCssSpace(v.trim());
      const t = parts[0];
      const r = parts[1] ?? t;
      const b = parts[2] ?? t;
      const l = parts[3] ?? r;
      decl.replaceWith(
        postcss.decl({ prop: "top", value: t }),
        postcss.decl({ prop: "right", value: r }),
        postcss.decl({ prop: "bottom", value: b }),
        postcss.decl({ prop: "left", value: l })
      );
    } else if (p === "inset-inline") {
      const parts = splitCssSpace(v.trim());
      decl.replaceWith(
        postcss.decl({ prop: "left", value: parts[0] }),
        postcss.decl({ prop: "right", value: parts[1] ?? parts[0] })
      );
    } else if (p === "inset-block") {
      const parts = splitCssSpace(v.trim());
      decl.replaceWith(
        postcss.decl({ prop: "top", value: parts[0] }),
        postcss.decl({ prop: "bottom", value: parts[1] ?? parts[0] })
      );
    } else if (p === "margin-block") {
      const parts = splitCssSpace(v.trim());
      decl.replaceWith(
        postcss.decl({ prop: "margin-top", value: parts[0] }),
        postcss.decl({ prop: "margin-bottom", value: parts[1] ?? parts[0] })
      );
    } else if (p === "margin-block-start") {
      decl.prop = "margin-top";
    } else if (p === "margin-block-end") {
      decl.prop = "margin-bottom";
    } else if (p === "margin-inline") {
      const parts = splitCssSpace(v.trim());
      decl.replaceWith(
        postcss.decl({ prop: "margin-left", value: parts[0] }),
        postcss.decl({ prop: "margin-right", value: parts[1] ?? parts[0] })
      );
    } else if (p === "padding-block") {
      const parts = splitCssSpace(v.trim());
      decl.replaceWith(
        postcss.decl({ prop: "padding-top", value: parts[0] }),
        postcss.decl({ prop: "padding-bottom", value: parts[1] ?? parts[0] })
      );
    } else if (p === "padding-inline") {
      const parts = splitCssSpace(v.trim());
      decl.replaceWith(
        postcss.decl({ prop: "padding-left", value: parts[0] }),
        postcss.decl({ prop: "padding-right", value: parts[1] ?? parts[0] })
      );
    } else if (p === "scale") {
      decl.replaceWith(postcss.decl({ prop: "transform", value: `scale(${v})` }));
    }
  });

  // Unwrap @supports (color: color-mix(...)) once its inner values have been converted to rgba()
  root.walkAtRules("supports", (at) => {
    if (/color-mix\(/i.test(at.params)) {
      if (at.nodes && at.nodes.length > 0) at.replaceWith(at.nodes);
      else at.remove();
    }
  });

  const compatCss = root.toString();
  return lightningcss.transform({
    filename: "android6-final.css",
    code: Buffer.from(compatCss),
    targets: { chrome: 44 << 16 },
    minify: true,
  }).code.toString();
}

export async function transformJsForAndroid6(rawJs: string): Promise<string> {
  const res = await esbuild.transform(rawJs, {
    target: "es2015",
    format: "iife",
    minify: true,
  });
  return res.code;
}
