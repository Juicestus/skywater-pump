import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // Follow the Express server's PORT from server/.env (server/src/config.ts defaults it to 5001).
  const serverEnv = loadEnv(mode, fileURLToPath(new URL('../server', import.meta.url)), '')
  const apiPort = serverEnv.PORT || '5001'

  return {
    plugins: [react()],
    // Send API calls to the Express server.
    server: {
      proxy: { '/api': `http://localhost:${apiPort}` },
    },
  }
})
