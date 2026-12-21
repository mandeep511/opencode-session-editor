import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig(() => {
  // Opt-in LAN mode mirrors the API server: localhost by default, all
  // interfaces when RECAST_LAN is set (scripts/dev.mjs --lan sets it).
  const lan = /^(1|true|yes|on)$/i.test(process.env.RECAST_LAN ?? "");
  return {
    root: path.resolve(__dirname, "src/web"),
    plugins: [react()],
    resolve: {
      alias: {
        "@shared": path.resolve(__dirname, "src/shared"),
      },
    },
    server: {
      host: lan ? "0.0.0.0" : "127.0.0.1",
      allowedHosts: lan ? (true as const) : undefined,
      port: 5173,
      strictPort: false,
      proxy: {
        // `/api/` keeps the dev server from swallowing the client module
        // `./api` (served as `/api.ts`) with the API proxy.
        "/api/": {
          target: "http://127.0.0.1:5177",
          changeOrigin: false,
        },
      },
    },
    build: {
      outDir: path.resolve(__dirname, "dist/web"),
      emptyOutDir: true,
      sourcemap: false,
      target: "es2022",
      rollupOptions: {
        output: {
          // React changes far less often than app code. A separate hashed chunk
          // lets the browser keep it across Recast rebuilds.
          manualChunks: {
            react: ["react", "react-dom", "react-dom/client"],
          },
        },
      },
    },
  };
});
