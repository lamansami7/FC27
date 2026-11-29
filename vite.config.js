import { defineConfig } from 'vite';

/**
 * FC27 dev server.
 *
 * Bound to 0.0.0.0 so the game can be tested from a phone on the same Wi-Fi,
 * and hosted under any domain (the preview sandbox uses a proxied hostname).
 * HMR intentionally uses the default (current origin) so it works on
 * localhost, LAN IPs and HTTPS proxies alike.
 */
export default defineConfig({
  base: './',
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: false,
    allowedHosts: true,
    open: false,
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
    strictPort: false,
    allowedHosts: true,
  },
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1600,
  },
});
