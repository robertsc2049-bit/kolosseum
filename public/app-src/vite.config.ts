import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import { build, defineConfig, type Plugin } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));

// The rest of the app's own code and styles, for a release, with it.
function alsoTheShell(): Plugin {
  return {
    name: "kolosseum-also-the-shell",
    async closeBundle() {
      if (!this.meta.watchMode) await build({ configFile: path.resolve(here, "vite.shell.config.ts") });
    }
  };
}

// The runtime for body tracking on form videos, served from our own site.
function poseRuntime(): Plugin {
  return {
    name: "kolosseum-pose-runtime",
    closeBundle() {
      const from = path.resolve(here, "../../node_modules/@mediapipe/tasks-vision/wasm");
      const to = path.resolve(here, "../app/pose/runtime");
      fs.mkdirSync(to, { recursive: true });
      for (const name of ["vision_wasm_internal.js", "vision_wasm_internal.wasm"]) fs.copyFileSync(path.join(from, name), path.join(to, name));
    }
  };
}

// DEV NOTE: This build does not own public/app/index.html - that file is
// still the live shell for every non-migrated route. Output lands under
// public/app/react-dist/ (inside the directory express.static() already
// serves) with stable, non-hashed filenames, so index.html only ever needs
// one hand-added <script> tag rather than Vite regenerating markup.
export default defineConfig({
  root: here,
  // A role's screens load beside the entry, wherever it was served from.
  base: "./",
  plugins: [react(), poseRuntime(), alsoTheShell()],
  build: {
    outDir: path.resolve(here, "../app/react-dist"),
    emptyOutDir: true,
    rollupOptions: {
      input: path.resolve(here, "main.tsx"),
      output: {
        entryFileNames: "kolosseum-react.js",
        chunkFileNames: "kolosseum-react-[name].js",
        assetFileNames: "kolosseum-react-[name][extname]"
      }
    }
  }
});
