import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

/* global process */

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_")
  const apiBaseUrl = env.VITE_API_BASE_URL || "http://localhost:5050"

  return {
    plugins: [react()],
    resolve: { dedupe: ["react", "react-dom"] },
    server: {
      fs: { allow: [fileURLToPath(new URL("..", import.meta.url))] },
      host: "0.0.0.0",
      port: 3000,
      strictPort: true,
      proxy: {
        '/api': {
          target: apiBaseUrl,
          changeOrigin: true
        }
      }
    }
  }
})
