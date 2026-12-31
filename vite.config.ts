import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

// The page may load its own files and nothing else. connect-src stops every
// fetch, XHR, WebSocket or beacon except to the exchange rate service, which is
// asked only when the person taps the button (see src/core/rate.ts).
const CSP = [
  "default-src 'none'", "script-src 'self'", "worker-src 'self'", "style-src 'self'",
  "font-src 'self'", "img-src 'self'", "manifest-src 'self'", "connect-src https://api.frankfurter.dev",
  "base-uri 'none'", "form-action 'none'",
].join("; ");

function offline(): Plugin {
  return {
    name: "offline",
    apply: "build",
    transformIndexHtml: (html) =>
      html.replace("<!--csp-->", `<meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
    closeBundle() {
      const files = readdirSync("dist", { recursive: true, withFileTypes: true })
        .filter((f) => f.isFile() && f.name !== "sw.js")
        .map((f) => relative("dist", join(f.parentPath, f.name)).replaceAll("\\", "/"))
        .sort();
      const hash = createHash("sha256");
      for (const f of files) hash.update(f).update(readFileSync(join("dist", f)));
      const sw = readFileSync("src/sw.js", "utf8")
        .replace("__VERSION__", hash.digest("hex").slice(0, 12))
        .replace("__FILES__", JSON.stringify(files));
      writeFileSync("dist/sw.js", sw);
    },
  };
}

export default defineConfig({
  base: "./",
  build: { target: "es2022", assetsInlineLimit: 0, modulePreload: { polyfill: false }, chunkSizeWarningLimit: 1500 },
  plugins: [offline()],
  test: { include: ["tests/**/*.test.ts"] },
});
