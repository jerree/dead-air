import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Optional LLM proxy (npm run dev:server). 127.0.0.1, not "localhost",
    // so Windows does not try ::1 while the proxy listens on IPv4 only.
    proxy: {
      "/api": "http://127.0.0.1:8787",
    },
  },
  optimizeDeps: {
    exclude: ["@dead-air/engine", "@dead-air/ui"],
  },
});
