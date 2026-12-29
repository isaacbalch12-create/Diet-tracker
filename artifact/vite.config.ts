/**
 * Builds Momentum as a Claude artifact: the hosted app's pages, components and
 * API route handlers, bundled for the browser with small stand-ins for the
 * Next.js and Node pieces (see src/shims). Output: artifact/dist.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");
const shim = (f: string) => path.join(here, "src/shims", f);

// Modules of the hosted app replaced wholesale in the artifact (matched after resolution,
// so relative imports such as "../db" are caught too).
const replaced: Record<string, string> = {
  [path.join(repo, "src/lib/db/index.ts")]: shim("db.ts"),
  [path.join(repo, "src/lib/auth.ts")]: shim("auth.ts"),
  [path.join(repo, "src/lib/ai/client.ts")]: shim("ai-client.ts"),
};

const replaceModules: Plugin = {
  name: "momentum-replace-modules",
  enforce: "pre",
  async resolveId(source, importer, options) {
    if (!importer || importer.startsWith(path.join(here, "src/shims"))) return null;
    const r = await this.resolve(source, importer, { ...options, skipSelf: true });
    if (r && replaced[r.id]) return replaced[r.id];
    return null;
  },
};

export default defineConfig({
  root: here,
  base: "./",
  publicDir: "public",
  plugins: [replaceModules, react(), tailwindcss()],
  resolve: {
    alias: [
      { find: /^@\//, replacement: `${path.join(repo, "src")}/` },
      { find: /^next\/link$/, replacement: shim("next-link.tsx") },
      { find: /^next\/navigation$/, replacement: shim("next-navigation.ts") },
      { find: /^next\/server$/, replacement: shim("next-server.ts") },
      { find: /^(node:)?crypto$/, replacement: shim("node-crypto.ts") },
    ],
  },
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
  },
  optimizeDeps: { exclude: ["@electric-sql/pglite"] },
  server: { fs: { allow: [repo] } },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 20000,
    sourcemap: false,
  },
});
