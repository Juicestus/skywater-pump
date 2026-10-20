import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Send API calls to the Express server (server/src/config.ts defaults PORT to 5000).
  server: {
    proxy: { '/api': 'http://localhost:5000' },
  },
})
