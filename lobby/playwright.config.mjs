import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: './tests',
  timeout: 45_000,
  expect: { timeout: 10_000 },
  workers: 1,
  reporter: [['list']],
  use: { baseURL: process.env.BASE_URL ?? 'http://127.0.0.1:8080', locale: 'zh-CN', channel: 'chromium' },
  projects: [
    { name: '桌面', use: { ...devices['Desktop Chrome'], channel: 'chromium', viewport: { width: 1280, height: 860 } } },
    { name: '手机 360', use: { ...devices['Pixel 5'], channel: 'chromium', viewport: { width: 360, height: 640 } } },
  ],
});
