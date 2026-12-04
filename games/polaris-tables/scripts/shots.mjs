// 本地截图：三款游戏 × 手机 360×640 / 桌面，首页 → 房间 → 对局（用于检查统一牌桌的视觉）
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import path from 'node:path';
const out = process.argv[2] ?? 'shots';
const games = [['swim', 4501], ['pig', 4502], ['bell', 4503]];
const procs = games.map(([g, port]) =>
  spawn('node', ['packages/server/dist/index.js'], {
    env: { ...process.env, GAME: g, PORT: String(port), PATH_PREFIX: `/${g}`, SERVE_CLIENT_DIR: `packages/client/dist/${g}`, DEEPSEEK_API_KEY: '', BOT_THINK_SCALE: '0.5', MAX_ROOMS_PER_IP: '0' },
    stdio: 'ignore',
  }),
);
await new Promise((r) => setTimeout(r, 1500));
const browser = await chromium.launch({ channel: 'chromium' });
try {
  for (const [g, port] of games) {
    for (const [label, vp] of [['m', { width: 360, height: 640 }], ['d', { width: 1280, height: 800 }]]) {
      const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 2, isMobile: label === 'm', hasTouch: label === 'm', serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.goto(`http://127.0.0.1:${port}/${g}/`);
      await page.getByTestId('tutorial-skip').click();
      await page.getByTestId('nickname').fill('阿明');
      await page.screenshot({ path: path.join(out, `${g}-${label}-1home.png`) });
      await page.getByTestId('create-room').click();
      for (const l of ['easy', 'normal', 'hard', 'normal', 'hard']) await page.getByTestId(`add-bot-${l}`).click();
      await page.waitForTimeout(600);
      await page.screenshot({ path: path.join(out, `${g}-${label}-2room.png`), fullPage: false });
      await page.getByTestId('start').click();
      await page.waitForTimeout(label === 'm' ? 5000 : 3000);
      await page.screenshot({ path: path.join(out, `${g}-${label}-3game.png`) });
      if (label === 'm') {
        await page.waitForTimeout(5000);
        await page.screenshot({ path: path.join(out, `${g}-${label}-4game.png`) });
      }
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  for (const p of procs) p.kill();
}
console.log('done');
