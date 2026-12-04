import { chromium } from 'playwright';
const BASE = 'http://127.0.0.1:4403';
const OUT = 'e2e/screenshots';
const browser = await chromium.launch();
async function home(ctx, n) { const p = await ctx.newPage(); await p.goto(BASE); await p.getByTestId('nickname-input').fill(n); return p; }

async function scenario(decks, players, tag) {
  const ctxs = [], pages = [];
  for (let i = 0; i < players; i++) {
    const c = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, locale: 'zh-CN' });
    ctxs.push(c); pages.push(await home(c, `玩家${i + 1}`));
  }
  await pages[0].getByTestId('create-room').click();
  await pages[0].getByRole('button', { name: '游戏配置' }).click();
  await pages[0].getByRole('button', { name: String(decks), exact: true }).first().click();
  await pages[0].waitForTimeout(300);
  const code = (await pages[0].getByTestId('room-code').textContent()).trim();
  for (let i = 1; i < players; i++) {
    await pages[i].getByTestId('open-join').click();
    await pages[i].getByTestId('room-code-input').fill(code);
    await pages[i].getByTestId('join-room').click();
    await pages[i].getByTestId('toggle-ready').click();
  }
  await pages[0].getByTestId('start-game').click();
  await pages[0].getByTestId('game-header').waitFor({ timeout: 30000 });
  await pages[0].waitForTimeout(900);

  const count = Number(await pages[0].getByTestId('hand-size').getAttribute('data-count'));
  const m = await pages[0].evaluate(() => {
    const els = [...document.querySelectorAll('[data-testid="hand-card"]')];
    const tops = els.map((e) => Math.round(e.getBoundingClientRect().top));
    const r = els[0].getBoundingClientRect();
    const viewport = document.querySelector('[data-testid="hand-card"]').closest('.max-h-\\[44vh\\], .sm\\:max-h-\\[38vh\\]');
    return {
      perRow: tops.filter((t) => t === tops[0]).length,
      rows: new Set(tops).size,
      w: Math.round(r.width), h: Math.round(r.height),
      visibleArea: viewport ? Math.round(viewport.getBoundingClientRect().height) : 0,
    };
  });
  const visibleRows = Math.floor(m.visibleArea / (m.h + 4));
  console.log(`[${tag}] ${decks} 副 / ${players} 人 → ${count} 张 | 牌 ${m.w}×${m.h}px | 每行 ${m.perRow} 张 · 共 ${m.rows} 行（可视约 ${visibleRows} 行 ≈ ${visibleRows * m.perRow} 张）`);
  await pages[0].screenshot({ path: `${OUT}/${tag}.png` });
  for (const c of ctxs) await c.close();
}

await scenario(2, 2, '40-hand-2deck-2p');
await scenario(4, 2, '41-hand-4deck-2p');
await scenario(2, 6, '42-hand-2deck-6p');
console.log('done');
await browser.close();
