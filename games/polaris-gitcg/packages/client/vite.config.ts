import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = process.env.VITE_BASE || '/gitcg/';

export default defineConfig({
  base: BASE,
  resolve: {
    alias: {
      '@gitcg/shared': fileURLToPath(new URL('../shared/src/index.ts', import.meta.url)),
    },
  },
  plugins: [react()],
  server: {
    host: true,
    port: 5177,
    proxy: {
      [`${BASE}socket.io`]: {
        target: 'http://127.0.0.1:3005',
        ws: true,
        changeOrigin: true,
        rewrite: (p) => p.slice(BASE.length - 1),
      },
      [`${BASE}api`]: {
        target: 'http://127.0.0.1:3005',
        changeOrigin: true,
        rewrite: (p) => p.slice(BASE.length - 1),
      },
    },
  },
  build: {
    outDir: path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'dist'),
    emptyOutDir: true,
    target: 'es2020',
  },
});
