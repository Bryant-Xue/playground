/**
 * Playwright 端到端：真实浏览器 + 真实 WebSocket，两款游戏各起一个生产构建的服务端
 * （PATH_PREFIX 模拟 Caddy 的子路径），桌面与 360×640 手机两套视口。
 *
 *   npm run build && npx playwright test
 */
import { defineConfig, devices } from '@playwright/test';

const server = (game: 'swim' | 'pig' | 'bell', port: number) => ({
  command: `node packages/server/dist/index.js`,
  url: `http://127.0.0.1:${port}/healthz`,
  reuseExistingServer: false,
  timeout: 60_000,
  env: {
    GAME: game,
    PORT: String(port),
    HOST: '127.0.0.1',
    PATH_PREFIX: `/${game}`,
    SERVE_CLIENT_DIR: `packages/client/dist/${game}`,
    BOT_THINK_SCALE: '0.15',
    SHOWDOWN_MS: '1500',
    DISCONNECT_GRACE_MS: '20000',
    MAX_ROOMS_PER_IP: '0',
    SOCIAL_COOLDOWN_MS: '0',
    RATE_LIMIT_MAX: '100000',
    DEEPSEEK_API_KEY: '',
  },
});

export default defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    locale: 'zh-CN',
    launchOptions: { channel: 'chromium' },
  },
  projects: [
    { name: '桌面', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 860 }, launchOptions: { channel: 'chromium' } } },
    {
      name: '手机 360x640',
      use: {
        browserName: 'chromium',
        viewport: { width: 360, height: 640 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
        userAgent: 'Mozilla/5.0 (Linux; Android 13; Pixel 5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36',
        launchOptions: { channel: 'chromium' },
      },
    },
  ],
  webServer: [server('swim', 4173), server('pig', 4174), server('bell', 4175)],
});
