import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, path.resolve(__dirname, ".."), "");
  const proxyTarget = env.VITE_BACKEND_PROXY_TARGET || "http://localhost:8008";

  return {
    plugins: [react()],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
    server: {
      host: "0.0.0.0",
      port: 5178,
      strictPort: true,
      allowedHosts: [
        ".trycloudflare.com",
        ".lhr.life",
        ".free.pinggy.net",
        ".pinggy-free.link",
        "localhost",
        "127.0.0.1",
      ],
      proxy: {
        "/api": {
          target: proxyTarget,
          changeOrigin: true,
          secure: false,
        },
      },
    },
    preview: {
      host: "0.0.0.0",
      port: 5178,
      strictPort: true,
      allowedHosts: [
        ".trycloudflare.com",
        ".lhr.life",
        ".free.pinggy.net",
        ".pinggy-free.link",
        "localhost",
        "127.0.0.1",
      ],
      proxy: {
        "/api": {
          target: proxyTarget,
          changeOrigin: true,
          secure: false,
        },
      },
    },
    test: {
      globals: true,
      environment: "jsdom",
      setupFiles: "./src/test/setup.ts",
      include: ["src/**/*.{test,spec}.{ts,tsx}"],
      css: false,
    },
  };
});
