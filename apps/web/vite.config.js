import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

/* global process */

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_")
  const apiBaseUrl = env.VITE_API_BASE_URL || "http://localhost:5050"

  return {
    plugins: [react()],
    server: {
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
