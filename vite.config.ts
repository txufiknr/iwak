import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  root: fileURLToPath(new URL("./demo", import.meta.url)),
  server: {
    host: true,
    port: 5173,
    strictPort: true,
  },
});
