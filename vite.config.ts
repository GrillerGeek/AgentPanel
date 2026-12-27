import { defineConfig } from "vite";
import { configDefaults } from "vitest/config";
import react from "@vitejs/plugin-react";

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(async () => ({
  plugins: [react()],

  test: {
    // Git worktrees parked under .claude/ carry their own copy of the tests;
    // they have no node_modules of their own and must not run from here.
    exclude: [...configDefaults.exclude, "**/.claude/**"],
    setupFiles: ["./src/test/setup.ts"],
  },

  build: {
    // Crash reporting (docs/superpowers/specs/2026-07-23-crash-reporting-design.md):
    // "hidden" emits .map files (for the release workflow's Sentry upload
    // step) without adding //# sourceMappingURL comments to the shipped JS,
    // so the maps aren't fetchable/linked from the installed app.
    sourcemap: "hidden",
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
