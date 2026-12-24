import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  // Dev-only proxy: the browser talks to localhost:3000 (same origin, so the
  // httpOnly auth cookie works and there's no CORS), and Vite forwards to the
  // gateway. The gateway routes to every service and adds the internal secret;
  // the services themselves reject direct traffic.
  const target = env.VITE_API_PROXY_TARGET || "http://localhost:4000";

  return {
    plugins: [react()],
    server: {
      host: true,
      port: 3000,
      proxy: {
        "/v1/api": { target, changeOrigin: true },
        "/socket.io": { target, ws: true, changeOrigin: true },
      },
    },
  };
});
