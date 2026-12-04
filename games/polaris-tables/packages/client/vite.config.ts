import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath } from 'node:url';

/**
 * 同一份前端代码构建两款游戏：GAME=swim → dist/swim（部署在 /swim/），GAME=pig → dist/pig（/pig/）。
 * 可用 BASE_PATH 覆盖部署前缀。
 */
const GAME = process.env.GAME === 'pig' ? 'pig' : process.env.GAME === 'bell' ? 'bell' : process.env.GAME === 'uno' ? 'uno' : 'swim';
const META = {
  swim: { title: '游泳31', name: '游泳31 · Schwimmen', theme: '#0a2433', desc: '游泳31：德国民间纸牌，换牌凑 31 分，敲门、游泳、活到最后。2–8 人在线对战，支持电脑玩家。', port: 3001 },
  bell: { title: '夜市抢铃', name: '夜市抢铃 · Night Market Snap', theme: '#1f1530', desc: '夜市抢铃：轮流翻牌，看到对子就拍铃，手快有、手慢无；老板盯着时可别乱拍。2–8 人在线拼手速，支持电脑玩家。', port: 3003 },
  pig: { title: '贪心猪', name: '贪心猪 · Pig Dice', theme: '#2a1220', desc: '贪心猪：经典骰子游戏，掷出 1 就白干——见好就收还是再掷一次？2–8 人在线对战，支持电脑玩家。', port: 3002 },
  uno: { title: 'UNO 纸牌', name: 'UNO 纸牌 · UNO', theme: '#0b2b23', desc: 'UNO 纸牌：经典四色接龙，跳过、反转、+2/+4 叠加与万能变色。2–8 人在线对战，支持电脑玩家与 AI 陪玩。', port: 3004 },
}[GAME];
const BASE = (() => {
  const raw = process.env.BASE_PATH ?? `/${GAME}/`;
  const lead = raw.startsWith('/') ? raw : `/${raw}`;
  return lead.endsWith('/') ? lead : `${lead}/`;
})();
const esc = BASE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function htmlVars(): Plugin {
  return {
    name: 'html-vars',
    enforce: 'pre',
    transformIndexHtml(html) {
      return html
        .replaceAll('{{GAME}}', GAME)
        .replaceAll('{{TITLE}}', META.title)
        .replaceAll('{{DESCRIPTION}}', META.desc)
        .replaceAll('{{THEME_COLOR}}', META.theme)
        .replaceAll('{{BASE}}', BASE);
    },
  };
}

export default defineConfig(({ mode }) => ({
  base: BASE,
  define: { __GAME__: JSON.stringify(GAME) },
  resolve: {
    alias: {
      '@pt/shared': fileURLToPath(new URL('../shared/src/index.ts', import.meta.url)),
      // 只把当前这款游戏的桌面 / 教程 / 设置项打进包里
      '@game': fileURLToPath(new URL(`./src/games/${GAME}/module.tsx`, import.meta.url)),
    },
  },
  plugins: [
    react(),
    htmlVars(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: [`favicon-${GAME}.svg`, `icons/${GAME}-192.png`],
      manifest: {
        name: META.name,
        short_name: META.title,
        description: META.desc,
        lang: 'zh-CN',
        id: BASE,
        start_url: BASE,
        scope: BASE,
        display: 'standalone',
        orientation: 'portrait',
        background_color: META.theme,
        theme_color: META.theme,
        categories: ['games', 'entertainment'],
        icons: [
          { src: `icons/${GAME}-192.png`, sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: `icons/${GAME}-512.png`, sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: `icons/${GAME}-maskable-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,webp,woff2}'],
        // 只打包本游戏的资源
        globIgnores: (['swim', 'pig', 'bell', 'uno'] as const).filter((g) => g !== GAME).map((g) => `**/*${g}*`),
        navigateFallbackDenylist: [new RegExp(`^${esc}socket\\.io`), new RegExp(`^${esc}api`), new RegExp(`^${esc}healthz`)],
        runtimeCaching: [],
      },
      devOptions: { enabled: false },
    }),
  ],
  server: {
    host: true,
    port: { swim: 5173, pig: 5174, bell: 5175, uno: 5176 }[GAME],
    proxy: {
      [`${BASE}socket.io`]: { target: `http://localhost:${META.port}`, ws: true, changeOrigin: true, rewrite: (p: string) => p.slice(BASE.length - 1) },
      [`${BASE}api`]: { target: `http://localhost:${META.port}`, changeOrigin: true, rewrite: (p: string) => p.slice(BASE.length - 1) },
    },
  },
  build: {
    outDir: `dist/${GAME}`,
    emptyOutDir: true,
    sourcemap: mode !== 'production',
    target: 'es2020',
    chunkSizeWarningLimit: 900,
  },
}));
