import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base so the same bundle works from a file:// Electron window and
  // from a Capacitor webview, not just from a web server root.
  base: './',
  build: {
    target: 'es2022',
    outDir: 'dist',
    assetsInlineLimit: 0,
    sourcemap: true,
  },
  server: { host: true, port: 5173 },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
