import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// Server routes proxied to the local Fastify server. They must be excluded
// from the service worker's SPA navigation fallback so API paths never get
// answered with index.html.
const apiRoutes = ['/auth', '/users', '/conversations', '/health']
const apiRoutePattern = new RegExp(`^(${apiRoutes.join('|')})(/|$)`)

// https://vite.dev/config/
export default defineConfig({
  devtools: {
    // Remove this `apply` property to enable devtools for build as well
    apply: 'serve',
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        id: '/',
        name: 'Ionic Messenger',
        short_name: 'Messenger',
        description: 'Chat with your team in real time.',
        lang: 'en',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#f4f6fb',
        theme_color: '#6366f1',
        icons: [
          {
            src: '/pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/maskable-icon-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
        screenshots: [
          {
            src: '/screenshot/messages-narrow.jpg',
            sizes: '576x1280',
            type: 'image/jpeg',
            form_factor: 'narrow',
            label: 'Messages',
          },
          {
            src: '/screenshot/messages-wide.png',
            sizes: '3840x2400',
            type: 'image/png',
            form_factor: 'wide',
            label: 'Messages',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff,woff2}'],
        // Screenshots are install-dialog artwork, not app shell: keep them
        // out of the offline precache.
        globIgnores: ['screenshot/**'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [apiRoutePattern],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
      },
    }),
  ],
  server: {
    // Local serverless Fastify server (see ../serverless). Avoids browser CORS.
    proxy: Object.fromEntries(
      apiRoutes.map((route) => [route, 'http://localhost:3000']),
    ),
  },
})
