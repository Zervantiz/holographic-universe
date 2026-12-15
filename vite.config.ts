import { defineConfig } from "vite";

export default defineConfig({
  root: "experiment",
  publicDir: "../public",
  build: {
    outDir: "../dist",
    emptyOutDir: true
  },
  server: {
    host: "0.0.0.0"
  }
});
