import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import packageJson from "./package.json" with { type: "json" };

const externalPackages = Object.keys({ ...packageJson.dependencies, ...packageJson.peerDependencies });

export default defineConfig({
  plugins: [react()],
  build: {
    lib: {
      entry: {
        index: "src/index.ts",
        preview: "src/preview.tsx",
        events: "src/events.ts",
        storage: "src/storage.ts",
        "artifacts/default": "src/artifacts/default.ts",
        "artifacts/crossroads-ui": "src/artifacts/crossroads-ui.ts",
      },
      formats: ["es"],
    },
    rollupOptions: {
      // Declared dependencies stay imports. A consumer then installs one copy of
      // each, gets their fixes without a release here, and keeps their licenses.
      external: (id) => externalPackages.some((name) => id === name || id.startsWith(`${name}/`)),
      output: {
        assetFileNames: "styles.css",
      },
    },
  },
});
