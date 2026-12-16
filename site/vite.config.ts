import { fileURLToPath, URL } from "node:url";
import { defineConfig, type Plugin } from "vite";

// GitHub Pages serves the project site from github.com/BankkRoll/scopedeck at /scopedeck/.
const base = "/scopedeck/";
const appSrc = fileURLToPath(new URL("../src", import.meta.url));

/**
 * Adds `<link rel="preload">` for the two faces the first screen renders with. The hashed font
 * file names only exist after bundling, so this has to run on the generated HTML.
 */
function preloadHeroFonts(patterns: readonly RegExp[]): Plugin {
  return {
    name: "scopedeck-site:preload-fonts",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(_html, ctx) {
        const files = Object.keys(ctx.bundle ?? {}).filter((file) =>
          patterns.some((pattern) => pattern.test(file)),
        );
        return files.map((file) => ({
          tag: "link",
          attrs: { rel: "preload", as: "font", type: "font/woff2", href: `${base}${file}`, crossorigin: "" },
          injectTo: "head" as const,
        }));
      },
    },
  };
}

// The site practises what the app does: no remote scripts, styles or fonts. `data:` images are
// the film grain's inline SVG noise.
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join("; ");

/**
 * Adds the Content Security Policy as a meta tag. Build only: the dev server injects inline
 * styles for hot reloading, which this policy would block.
 */
function contentSecurityPolicy(): Plugin {
  return {
    name: "scopedeck-site:csp",
    apply: "build",
    transformIndexHtml: () => [
      {
        tag: "meta",
        attrs: { "http-equiv": "Content-Security-Policy", content: CONTENT_SECURITY_POLICY },
        injectTo: "head-prepend",
      },
    ],
  };
}

export default defineConfig({
  base,
  resolve: {
    alias: { "@": appSrc },
  },
  server: {
    // The film engine and the domain code live in the app's src/, outside this folder.
    fs: { allow: [fileURLToPath(new URL("..", import.meta.url))] },
  },
  build: {
    target: "es2022",
    outDir: "dist",
    emptyOutDir: true,
    assetsInlineLimit: 0,
    // The renderer chunk is Three.js; it loads only when the film dialog opens, never on page load.
    chunkSizeWarningLimit: 600,
  },
  plugins: [
    contentSecurityPolicy(),
    preloadHeroFonts([
      /instrument-serif-latin-400-normal-[\w-]+\.woff2$/,
      /familjen-grotesk-latin-400-normal-[\w-]+\.woff2$/,
    ]),
  ],
});
