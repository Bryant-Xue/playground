/**
 * 本地逐帧检查「按住摇骰 → 松手掷出」：起一个贪心猪服务，按住按钮，把骰子区域连拍成一张拼图。
 *   npm run build && node scripts/hold-frames.mjs [输出目录] [single|double]
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const out = process.argv[2] ?? 'hold-frames';
const mode = process.argv[3] ?? 'single';
mkdirSync(out, { recursive: true });
const port = 4611;
const server = spawn('node', ['packages/server/dist/index.js'], {
  env: { ...process.env, GAME: 'pig', PORT: String(port), HOST: '127.0.0.1', PATH_PREFIX: '/pig', SERVE_CLIENT_DIR: 'packages/client/dist/pig', DEEPSEEK_API_KEY: '', MAX_ROOMS_PER_IP: '0' },
  stdio: 'ignore',
});
try {
  for (let i = 0; i < 50; i += 1) {
    if (await fetch(`http://127.0.0.1:${port}/healthz`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  const browser = await chromium.launch({ channel: 'chromium' });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await page.goto(`http://127.0.0.1:${port}/pig/`);
  await page.getByTestId('tutorial-next').click();
  await page.getByTestId('tutorial-skip').click();
  await page.getByTestId('nickname').fill('试摇');
  await page.getByTestId('create-room').click();
  await page.getByTestId('add-bot-easy').click();
  if (mode === 'double') {
    await page.getByTestId('toggle-config').click();
    await page.getByRole('button', { name: /双骰/ }).click();
  }
  await page.getByTestId('start').click();
  const roll = page.getByTestId('roll');
  for (let i = 0; i < 100 && !(await roll.isEnabled()); i += 1) await page.waitForTimeout(300);
  const box = await page.getByTestId('dice').boundingBox();
  const clip = { x: box.x + box.width / 2 - 95, y: box.y + box.height / 2 - 95, width: 190, height: 170 };
  const rb = await roll.boundingBox();
  const shots = [];
  const snap = async (label) => shots.push({ label, png: (await page.screenshot({ clip })).toString('base64') });
  await snap('静止');
  await page.mouse.move(rb.x + rb.width / 2, rb.y + rb.height / 2);
  await page.mouse.down();
  const t0 = Date.now();
  for (const at of [60, 140, 240, 360, 500, 650, 800, 1000, 1200, 1500, 1800]) {
    await page.waitForTimeout(Math.max(0, at - (Date.now() - t0)));
    await snap(`按住 ${at}ms`);
  }
  await page.mouse.up();
  const t1 = Date.now();
  for (const at of [40, 120, 220, 340, 480, 620, 780, 950, 1150, 1400]) {
    await page.waitForTimeout(Math.max(0, at - (Date.now() - t1)));
    await snap(`松手 +${at}ms`);
  }
  const sheet = await browser.newPage({ viewport: { width: 1000, height: 100 } });
  await sheet.setContent(`<body style="margin:0;background:#111;display:grid;grid-template-columns:repeat(6,1fr);gap:4px;padding:4px;font:12px sans-serif;color:#fff">${shots.map((s) => `<figure style="margin:0"><img src="data:image/png;base64,${s.png}" style="width:100%;display:block"><figcaption style="text-align:center;padding:2px">${s.label}</figcaption></figure>`).join('')}</body>`);
  await sheet.screenshot({ path: `${out}/${mode}.png`, fullPage: true });
  await browser.close();
  console.log(`${out}/${mode}.png`);
} finally {
  server.kill();
}
