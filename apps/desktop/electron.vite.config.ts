import { resolve } from "node:path";
import { defineConfig } from "electron-vite";
import react from "@vitejs/plugin-react";

// Workspace packages ship TypeScript source, so they are bundled rather than externalised.
const bundled = ["@dispatch/shared"];

// `.env` lives at the repo root. Only VITE_* values (public ones) are read into the build.
const envDir = resolve(__dirname, "../..");

export default defineConfig({
  main: {
    envDir,
    envPrefix: ["VITE_"],
    build: {
      externalizeDeps: { exclude: bundled },
    },
  },
  preload: {
    build: {
      externalizeDeps: { exclude: bundled },
      rollupOptions: {
        // Sandboxed preload scripts must be CommonJS.
        output: { format: "cjs", entryFileNames: "[name].cjs" },
      },
    },
  },
  renderer: {
    root: resolve(__dirname, "src/renderer"),
    build: {
      rollupOptions: { input: resolve(__dirname, "src/renderer/index.html") },
    },
    plugins: [react()],
  },
});
