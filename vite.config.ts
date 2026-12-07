import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  devtools: {
    // Remove this `apply` property to enable devtools for build as well
    apply: 'serve',
  },
  plugins: [react()],
  server: {
    proxy: {
      // Local serverless Fastify server (see ../serverless). Avoids browser CORS.
      '/auth': 'http://localhost:3000',
      '/users': 'http://localhost:3000',
      '/conversations': 'http://localhost:3000',
      '/health': 'http://localhost:3000',
    },
  },
})
