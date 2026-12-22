import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { createCollectorProxyConfig } from "./src/server/collector-proxy";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const collectorTarget = env.VITE_LOZANA_API_URL || "http://localhost:9308";
  // Server-only: a non-VITE_ variable is never exposed to the browser.
  const collectorApiKey = env.LOZA_API_KEY || undefined;
  const collectorProxy = (options?: { ws?: boolean }) =>
    createCollectorProxyConfig(collectorTarget, collectorApiKey, options);

  return {
    plugins: [react(), tailwindcss()],
    test: {
      exclude: ["e2e/**", "node_modules/**", "dist/**"],
    },
    resolve: {
      alias: {
        "@": `${import.meta.dirname}/src`,
      },
    },
    build: {
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                name: "vendor-core",
                test: /node_modules[\\/](react|react-dom|scheduler|react-router|react-router-dom|@tanstack[\\/]react-query)[\\/]/,
                priority: 30,
              },
              {
                name: "vendor-icons",
                test: /node_modules[\\/]lucide-react[\\/]/,
                priority: 20,
              },
            ],
          },
        },
      },
    },
    server: {
      port: 3000,
      proxy: {
        "/query": collectorProxy(),
        "/lql/query": collectorProxy(),
        "/lql/check": collectorProxy(),
        "/database": collectorProxy(),
        "/status": collectorProxy(),
        "/version": collectorProxy(),
        "/ready": collectorProxy(),
        "/health": collectorProxy(),
        "/tail": collectorProxy(),
        "/ws/tail": collectorProxy({ ws: true }),
        "/ws/ticket": collectorProxy(),
        "/events": collectorProxy(),
        "/error-groups": collectorProxy(),
        "/sinks": collectorProxy(),
        "/dlq": collectorProxy(),
        "/schema": collectorProxy(),
        "/collectors": collectorProxy({ ws: true }),
      },
    },
  };
});
