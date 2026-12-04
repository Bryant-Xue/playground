/**
 * Playwright 端到端配置。
 *
 * 与 Vitest 的单元/集成测试分离：这里跑的是**真实浏览器 + 真实 WebSocket**，
 * 覆盖「两个浏览器互相对战」这类必须用浏览器才能验证的场景。
 *
 * 运行：
 *   1) npm run build                     # 构建前后端
 *   2) npx playwright install chromium   # 首次需要下载浏览器
 *   3) npm run test:e2e
 */

import { defineConfig, devices } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientDist = path.resolve(here, 'packages/client/dist');

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 12_000 },
  fullyParallel: false,
  // 多个浏览器同时连接同一个房间服务，串行执行更稳定
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    locale: 'zh-CN',
  },
  projects: [
    {
      name: '桌面 Chrome',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 860 } },
    },
    {
      // 移动端使用 Chromium 的移动仿真（视口 + 触控 + 移动 UA），
      // 不需要额外下载 WebKit；如需真机 Safari 内核验证，可在本地
      // `npx playwright install webkit` 后另加一个使用 devices['iPhone 12'] 的项目。
      name: '移动端 Chromium',
      use: {
        browserName: 'chromium',
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 3,
        isMobile: true,
        hasTouch: true,
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
      },
    },
  ],
  webServer: {
    // 直接跑生产构建产物 + 同源静态托管，最接近真实部署形态
    command: `node packages/server/dist/index.js`,
    url: 'http://127.0.0.1:4173/healthz',
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      PORT: '4173',
      HOST: '127.0.0.1',
      NODE_ENV: 'production',
      SERVE_CLIENT_DIR: clientDist,
      // 让断线保留期足够长，便于测试重连
      DISCONNECT_GRACE_MS: '20000',
      MAX_ROOMS_PER_IP: '0',
      SOCIAL_COOLDOWN_MS: '0',
    },
  },
});
