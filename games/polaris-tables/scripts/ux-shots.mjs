import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
const out = process.argv[2];
const start = (game, port) => spawn('node', ['packages/server/dist/index.js'], { env: { ...process.env, GAME: game, PORT: String(port), HOST: '127.0.0.1', PATH_PREFIX: `/${game}`, SERVE_CLIENT_DIR: `packages/client/dist/${game}`, DEEPSEEK_API_KEY: '', MAX_ROOMS_PER_IP: '0', BOT_THINK_SCALE: '0.5', SHOWDOWN_MS: '6500' }, stdio: 'ignore' });
// LIVE=1：直接检查线上站点（不起本地服务）
const LIVE = process.env.LIVE === '1';
const servers = LIVE ? [] : [start('bell', 4621), start('swim', 4622)];
if (!LIVE) await new Promise((r) => setTimeout(r, 1500));
const b = await chromium.launch({ channel: 'chromium' });
const shown = [];
async function enter(game, port, bots) {
  const p = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  await p.goto(LIVE ? `https://playground.polaris-vi.org/${game}/` : `http://127.0.0.1:${port}/${game}/`);
  if (LIVE) { await p.evaluate(() => navigator.serviceWorker?.ready.then(() => true)).catch(() => {}); await p.waitForTimeout(1500); }
  await p.getByTestId('tutorial-next').click();
  await p.getByTestId('tutorial-skip').click();
  await p.getByTestId('nickname').fill('我');
  await p.getByTestId('create-room').click();
  for (const l of bots) await p.getByTestId(`add-bot-${l}`).click();
  await p.getByTestId('start').click();
  await p.getByTestId('game-page').waitFor();
  shown.push(p);
  return p;
}
try {
  if (process.argv[3] !== 'swim') {
  // 夜市抢铃：等一次判定出现，截图；再自己乱拍一次截图
  const bell = await enter('bell', 4621, ['normal', 'hard', 'hard']);
  let got = 0;
  for (let i = 0; i < 400 && got < 2; i += 1) {
    if (await bell.getByTestId('flip').isEnabled()) await bell.getByTestId('flip').click({ timeout: 800 }).catch(() => {});
    const v = bell.getByTestId('bell-verdict');
    if (await v.isVisible()) {
      const txt = await v.textContent();
      if (got === 0 || /慢/.test(txt)) {
        got += 1;
        await bell.screenshot({ path: `${out}/bell-verdict-${got}.png` });
        console.log('bell verdict:', txt);
        console.log('bell box with verdict:', JSON.stringify(await bell.getByTestId('bell').boundingBox()));
        await bell.waitForTimeout(1500);
      }
    }
    await bell.waitForTimeout(120);
  }
  for (let i = 0; i < 100 && (await bell.getByTestId('bell-verdict').count()); i += 1) { if (await bell.getByTestId('flip').isEnabled()) await bell.getByTestId('flip').click({ timeout: 800 }).catch(() => {}); await bell.waitForTimeout(100); }
  console.log('bell box without verdict:', JSON.stringify(await bell.getByTestId('bell').boundingBox()));
  await bell.getByTestId('bell').dispatchEvent('pointerdown');
  await bell.waitForTimeout(90);
  await bell.screenshot({ path: `${out}/bell-press.png` });
  await bell.waitForTimeout(500);
  await bell.screenshot({ path: `${out}/bell-after-press.png` });
  }
  // 游泳31：自己换一张，拍飞行中和落地后；然后敲门看亮牌逐个翻
  const swim = await enter('swim', 4622, ['normal', 'normal', 'normal']);
  for (let i = 0; i < 200; i += 1) {
    if (await swim.getByTestId('dealer-keep').count()) { await swim.getByTestId('dealer-keep').click().catch(() => {}); continue; }
    if ((await swim.getByTestId('pass').count()) && (await swim.getByTestId('pass').isEnabled())) break;
    await swim.waitForTimeout(200);
  }
  const hand = swim.getByTestId('hand').locator('button').first();
  const mid = swim.getByTestId('middle').locator('button').first();
  await hand.click();
  await mid.click();
  await swim.waitForTimeout(170);
  await swim.screenshot({ path: `${out}/swim-swap-flight.png` });
  await swim.waitForTimeout(500);
  await swim.screenshot({ path: `${out}/swim-swap-landed.png` });
  for (let i = 0; i < 200; i += 1) {
    if (await swim.getByTestId('dealer-keep').count()) { await swim.getByTestId('dealer-keep').click().catch(() => {}); continue; }
    if ((await swim.getByTestId('knock').count()) && (await swim.getByTestId('knock').isEnabled())) { await swim.getByTestId('knock').click(); break; }
    await swim.waitForTimeout(200);
  }
  await swim.getByTestId('showdown').waitFor({ timeout: 60000 });
  const t0 = Date.now();
  for (const at of [150, 900, 1700, 2900]) {
    await swim.waitForTimeout(Math.max(0, at - (Date.now() - t0)));
    await swim.screenshot({ path: `${out}/swim-showdown-${at}.png`, clip: { x: 0, y: 200, width: 390, height: 440 } });
  }
} finally {
  for (const p of shown) await p.getByTestId('leave-game').click({ timeout: 2000 }).catch(() => {});
  await new Promise((r) => setTimeout(r, 500));
  await b.close();
  servers.forEach((s) => s.kill());
}
