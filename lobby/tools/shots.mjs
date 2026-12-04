// 截图：node tools/shots.mjs [baseURL] [outDir]
import { chromium } from 'playwright';
const base = process.argv[2] ?? 'http://127.0.0.1:8080';
const out = process.argv[3] ?? 'shots';
const browser = await chromium.launch({ channel: 'chromium' });
const cases = [
  ['desktop-dark', { width: 1440, height: 900 }, 'dark', 1],
  ['desktop-light', { width: 1440, height: 900 }, 'light', 1],
  ['m360-dark', { width: 360, height: 640 }, 'dark', 2],
  ['m360-light', { width: 360, height: 640 }, 'light', 2],
];
for (const [name, viewport, scheme, dpr] of cases) {
  const ctx = await browser.newContext({ viewport, colorScheme: scheme, deviceScaleFactor: dpr, isMobile: dpr > 1, hasTouch: dpr > 1, locale: 'zh-CN', serviceWorkers: 'block' });
  const page = await ctx.newPage();
  await page.goto(base + '/');
  await page.locator('a.card, .card.is-down').first().waitFor();
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${out}/${name}.png` });
  await page.screenshot({ path: `${out}/${name}-full.png`, fullPage: true });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  console.log(name, 'horizontal overflow px =', overflow);
  if (name === 'desktop-dark') {
    await page.locator('a.card').first().hover();
    await page.waitForTimeout(500);
    await page.locator('.grid').screenshot({ path: `${out}/desktop-hover.png` });
    await page.getByTestId('join-input').fill('ZZZZZZ');
    await page.getByTestId('join-submit').click();
    await page.locator('.join.error').waitFor();
    await page.waitForTimeout(500);
    await page.locator('.hero').screenshot({ path: `${out}/desktop-join-error.png` });
  }
  await ctx.close();
}
await browser.close();
