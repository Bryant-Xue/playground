import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath } from 'node:url';

/**
 * 前端构建配置。
 *
 * 开发时通过 Vite 代理把 /socket.io 与 /api 转发到本地服务端，
 * 这样开发环境与生产环境（同源部署）使用完全相同的相对路径，
 * 避免出现「开发能连、上线连不上」这类问题。
 */
/**
 * 部署前缀。生产环境吹牛扑克挂在大厅站点的 /bluff/ 下（Caddy handle_path 去掉前缀再转发），
 * 所以默认就是 /bluff/；若要单独部署在域名根路径，构建时设置 BASE_PATH=/。
 */
const BASE = (() => {
  const raw = process.env.BASE_PATH ?? '/bluff/';
  const withLead = raw.startsWith('/') ? raw : `/${raw}`;
  return withLead.endsWith('/') ? withLead : `${withLead}/`;
})();
const esc = BASE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export default defineConfig(({ mode }) => ({
  base: BASE,
  resolve: {
    alias: {
      '@bluff-cards/shared': fileURLToPath(
        new URL('../shared/src/index.ts', import.meta.url),
      ),
    },
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/icon-192.png', 'icons/icon-512.png', 'favicon.svg'],
      manifest: {
        name: 'Bluff Cards 吹牛扑克',
        short_name: 'Bluff Cards',
        description: '多人在线吹牛扑克：虚张声势、心理博弈、揭穿谎言',
        lang: 'zh-CN',
        id: BASE,
        start_url: BASE,
        scope: BASE,
        display: 'standalone',
        orientation: 'any',
        background_color: '#0b2b23',
        theme_color: '#0b2b23',
        categories: ['games', 'entertainment'],
        icons: [
          {
            src: 'icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,webp,woff2}'],
        // 游戏核心是实时联网，页面本身只做静态资源缓存；
        // 绝不缓存 /socket.io 或 /api，避免出现「离线的旧状态」。
        navigateFallbackDenylist: [
          new RegExp(`^${esc}socket\\.io`),
          new RegExp(`^${esc}api`),
          new RegExp(`^${esc}healthz`),
        ],
        runtimeCaching: [],
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
  server: {
    host: true,
    port: 5173,
    proxy: {
      [`${BASE}socket.io`]: {
        target: process.env.VITE_SERVER_URL ?? 'http://localhost:3000',
        ws: true,
        changeOrigin: true,
        rewrite: (p: string) => p.slice(BASE.length - 1),
      },
      [`${BASE}api`]: {
        target: process.env.VITE_SERVER_URL ?? 'http://localhost:3000',
        changeOrigin: true,
        rewrite: (p: string) => p.slice(BASE.length - 1),
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: mode !== 'production',
    target: 'es2020',
    chunkSizeWarningLimit: 900,
  },
}));
