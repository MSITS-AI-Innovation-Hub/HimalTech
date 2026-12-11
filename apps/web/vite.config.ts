import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// /api goes to services/api (FastAPI), which holds the AWS login and calls Bedrock.
// xfwd: pass the caller's address on, so the API's "this computer only" settings check sees a machine on the
// network as itself rather than as this proxy (127.0.0.1). Keep it if the dev server is served on the LAN.
export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': { target: 'http://127.0.0.1:8000', changeOrigin: true, xfwd: true } } },
})
