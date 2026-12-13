import { build } from "esbuild";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { rm } from "node:fs/promises";
const out = resolve(".feature-test.mjs");
try {
  await build({ entryPoints: ["scripts/feature-test.ts"], bundle: true, platform: "node", packages: "external", format: "esm", outfile: out });
  await import(pathToFileURL(out).href);
} finally { await rm(out, { force: true }); }
