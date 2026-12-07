import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/**
 * The answer the dev server gives when asked whether it is Hive's UI.
 *
 * The launcher used to treat *anything* listening on the UI port as Hive's
 * own UI and load it into the desktop window. On 2026-12-07 that put an
 * unrelated Next.js dev server on screen inside Hive's window. A marker
 * route settles it: only a server that says it is Hive's UI gets reused.
 */
export const HIVE_UI_MARKER = "hive-ui";

/** The path the marker answers on. */
export const HIVE_UI_MARKER_PATH = "/__hive/ping";

function hiveMarker(): Plugin {
  return {
    name: "hive-ui-marker",
    configureServer(server) {
      server.middlewares.use(HIVE_UI_MARKER_PATH, (_req, res) => {
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.setHeader("Cache-Control", "no-store");
        res.end(HIVE_UI_MARKER);
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), hiveMarker()],
  server: {
    port: 3000,
    strictPort: true,
  },
  // Assets are loaded via file:// once packaged, so paths must be relative.
  base: "./",
  build: {
    outDir: "dist",
  },
});
