import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { dedupe: ["react", "react-dom"] },
  server: {
    fs: { allow: [fileURLToPath(new URL("..", import.meta.url))] },
    host: "0.0.0.0",
    port: 5000,
    strictPort: true,
    hmr: {
      protocol: "ws",
      port: 5000,
    },
  },
});
