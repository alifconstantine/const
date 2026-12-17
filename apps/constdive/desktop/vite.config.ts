import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import electron from "vite-plugin-electron";
import path from "node:path";

export default defineConfig({
  base: "./",
  server: {
    port: 5180,
    strictPort: true,
  },
  build: {
    reportCompressedSize: false,
    emptyOutDir: true,
  },
  plugins: [
    react(),
    electron([
      {
        entry: "electron/main.ts",
        async onstart(args) {
          await args.startup([path.resolve(__dirname)]);
        },
        vite: {
          build: {
            outDir: "dist-electron",
            emptyOutDir: true,
            reportCompressedSize: false,
            rollupOptions: {
              external: ["sherpa-onnx-node"],
            },
          },
        },
      },
      {
        entry: "electron/preload.ts",
        onstart(args) {
          args.reload();
        },
        vite: {
          build: {
            outDir: "dist-electron",
            emptyOutDir: false,
            reportCompressedSize: false,
          },
        },
      },
    ]),
  ],
  resolve: {
    alias: [
      { find: "@", replacement: path.resolve(__dirname, "./src") },
    ],
  },
});
