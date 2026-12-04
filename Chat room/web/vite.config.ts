import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const API = process.env.CHAT_API ?? "http://localhost:4100";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5175,
    strictPort: true,
    // Cùng origin với SPA: browser chỉ thấy http://localhost:5175, không cần CORS.
    // changeOrigin=false giữ nguyên header Origin để server kiểm tra khi upgrade WebSocket.
    proxy: {
      "/api": { target: API, changeOrigin: false },
      "/uploads": { target: API, changeOrigin: false },
      "/ws": { target: API.replace(/^http/, "ws"), ws: true, changeOrigin: false },
    },
  },
  preview: { port: 5175, strictPort: true },
  build: { target: "es2022", sourcemap: true },
});
