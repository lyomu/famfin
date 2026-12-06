import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Same-origin /api proxy in dev so refresh cookies (Phase 1) work without cross-origin config.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: process.env.API_BASE_URL ?? 'http://localhost:3000', changeOrigin: false },
    },
  },
});
