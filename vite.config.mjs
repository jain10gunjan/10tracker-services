import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  root: "client",
  plugins: [react()],
  optimizeDeps: {
    include: ["react", "react-dom", "react-dom/client"],
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    /** Fail fast if 5173 is busy; otherwise Vite picks another port and bookmarked URLs load no JS. */
    strictPort: true,
    proxy: {
      // Proxy /api calls to the Node.js backend to avoid CORS in dev
      "/api": {
        target: "http://localhost:3000",
        changeOrigin: true,
      },
    },
  },
});