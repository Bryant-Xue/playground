// 用 Playwright 把 SVG 图标渲染成 PWA 需要的 PNG（192 / 512 / maskable 512）
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import path from 'node:path';
const dir = path.resolve('packages/client/public');
const browser = await chromium.launch({ channel: 'chromium' });
const page = await browser.newPage();
for (const game of ['swim', 'pig', 'bell', 'uno']) {
  const svg = readFileSync(path.join(dir, `favicon-${game}.svg`), 'utf8');
  for (const [name, size, pad] of [[`${game}-192`, 192, 0], [`${game}-512`, 512, 0], [`${game}-maskable-512`, 512, 0.12]]) {
    const bg = { swim: '#0a2433', pig: '#2a1220', bell: '#1f1530', uno: '#0b2b23' }[game];
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<html><body style="margin:0;background:${bg}"><div style="width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center">${svg.replace('<svg ', `<svg width="${size * (1 - pad * 2)}" height="${size * (1 - pad * 2)}" `)}</div></body></html>`);
    await page.screenshot({ path: path.join(dir, 'icons', `${name}.png`), omitBackground: pad === 0 });
  }
}
await browser.close();
console.log('icons ok');
