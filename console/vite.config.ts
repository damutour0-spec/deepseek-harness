import path from "path"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import { inspectAttr } from 'kimi-plugin-inspect-react'

const governanceApi = process.env.GOVERNANCE_API_URL ?? 'http://localhost:3000'

// https://vite.dev/config/
export default defineConfig({
  base: './',
  plugins: [inspectAttr(), react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: governanceApi,
        bypass(req: { headers: { accept?: string } }) {
          if (req.headers.accept?.includes('text/html')) return '/index.html';
        },
      },
      '/healthz': { target: governanceApi },
      '/auth': { target: governanceApi },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
