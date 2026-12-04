/**
 * 线上实测：手机尺寸打开贪心猪，和一个电脑玩家开局，逐掷核对「停稳后朝上的面 = 服务端点数」，并截图。
 *   node scripts/live-dice-check.mjs [输出目录] [站点根地址]
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const out = process.argv[2] ?? 'live-shots';
const base = process.argv[3] ?? 'https://playground.polaris-vi.org/pig/';
mkdirSync(out, { recursive: true });

function snapDie(die) {
  const cube = die.querySelector('.die3d-cube');
  const tilt = die.querySelector('.die3d-tilt');
  const cm = new DOMMatrix(getComputedStyle(cube).transform);
  const tm = new DOMMatrix(getComputedStyle(tilt).transform).multiply(cm);
  let up = 0, front = 0, minY = Infinity, maxZ = -Infinity;
  for (const face of cube.querySelectorAll('[data-face]')) {
    const fm = new DOMMatrix(getComputedStyle(face).transform);
    const value = Number(face.dataset.face);
    const y = cm.multiply(fm).transformPoint(new DOMPoint(0, 0, 0)).y;
    const z = tm.multiply(fm).transformPoint(new DOMPoint(0, 0, 0)).z;
    if (y < minY) [minY, up] = [y, value];
    if (z > maxZ) [maxZ, front] = [z, value];
  }
  return { up, front };
}

const browser = await chromium.launch({ channel: 'chromium' });
let bad = 0;
for (const mode of ['single', 'double']) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN' });
  const page = await ctx.newPage();
  await page.goto(base);
  // 第一次访问时 Service Worker 接管后页面会自动刷新一次：等它装好、刷新完再操作
  await page.evaluate(() => navigator.serviceWorker?.ready.then(() => true)).catch(() => {});
  await page.waitForTimeout(1500);
  await page.getByTestId('tutorial').waitFor();
  // 玩法说明里的静态骰子
  const tut = [];
  for (let i = 0; i < 6; i += 1) {
    const dice = await page.evaluate(`[...document.querySelectorAll('[data-testid=tutorial] [data-die3d]')].map(${snapDie.toString()})`);
    if (dice.length) {
      tut.push(dice.map((d) => d.up).join(','));
      if (mode === 'single') await page.screenshot({ path: `${out}/tutorial-${tut.length}.png` });
    }
    if (i < 5) await page.getByTestId('tutorial-next').click();
  }
  console.log(`[${mode}] 教程骰子朝上：${tut.join(' | ')}`);
  await page.getByTestId('tutorial-skip').click();
  await page.getByTestId('nickname').fill('实测');
  await page.getByTestId('create-room').click();
  await page.getByTestId('add-bot-normal').click();
  if (mode === 'double') {
    await page.getByTestId('toggle-config').click();
    await page.getByRole('button', { name: /双骰/ }).click();
  }
  await page.getByTestId('start').click();
  await page.locator('[data-testid=dice] [data-die3d]').first().waitFor();
  let last = '';
  let mine = 0;
  let shots = 0;
  const deadline = Date.now() + 150_000;
  while (mine < 6 && Date.now() < deadline) {
    if (await page.getByTestId('game-over').isVisible()) break;
    const roll = page.getByTestId('roll');
    const clicked = (await roll.isEnabled()) && (await roll.click({ timeout: 1500 }).then(() => true, () => false));
    // 等下一次停稳（自己的或电脑的）
    const settled = await page
      .waitForFunction((prev) => {
        const s = document.querySelector('[data-testid=dice]')?.getAttribute('data-settled') ?? '';
        return s && s !== prev ? s : false;
      }, last, { timeout: 6000 })
      .then((h) => h.jsonValue(), () => null);
    if (!settled) continue;
    last = settled;
    const rolled = settled.split(':')[1].split(',').map(Number);
    const dice = await page.evaluate(`[...document.querySelectorAll('[data-testid=dice] [data-die3d]')].map(${snapDie.toString()})`);
    const ok = dice.every((d, i) => d.up === rolled[i] && d.front === rolled[i]);
    if (!ok) bad += 1;
    if (clicked) mine += 1;
    console.log(`[${mode}] ${clicked ? '我' : '电脑'} 服务端 ${rolled.join(' ')} → 朝上 ${dice.map((d) => d.up).join(' ')} ${ok ? '✓' : '✗ 不一致'}`);
    if (shots < 4) {
      await page.waitForTimeout(250);
      shots += 1;
      await page.screenshot({ path: `${out}/${mode}-${shots}-rolled-${rolled.join('-')}.png` });
    }
  }
  await page.getByTestId('leave-game').click({ timeout: 3000 }).catch(() => {});
  await page.waitForTimeout(500);
  await ctx.close();
}
await browser.close();
console.log(bad ? `有 ${bad} 掷不一致` : '全部一致');
process.exit(bad ? 1 : 0);
