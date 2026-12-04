/**
 * 大厅端到端测试。BASE_URL 默认本地 Caddy（http://127.0.0.1:8080），
 * 线上实测：BASE_URL=https://playground.polaris-vi.org npx playwright test
 * 线上模式（LIVE=1）不会创建房间，只做只读检查。
 */
import { test, expect } from '@playwright/test';

const LIVE = !!process.env.LIVE;

async function createBluffRoom(browser) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/bluff/');
  await page.getByTestId('nickname-input').fill('房主');
  await page.getByTestId('create-room').click();
  const badge = page.getByTestId('room-code');
  await expect(badge).toBeVisible();
  const code = (await badge.textContent()).trim();
  expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
  // 地址栏同步到带前缀的新地址，邀请链接也是新地址
  await expect(page).toHaveURL(new RegExp(`/bluff/room/${code}$`));
  await expect(page.getByTestId('invite-link')).toContainText(`/bluff/room/${code}`);
  return { ctx, page, code };
}

test('大厅渲染卡片，点击卡片进入吹牛扑克', async ({ page }) => {
  await page.goto('/');
  const card = page.locator('a.card[data-game="bluff"]');
  await expect(card).toBeVisible();
  await expect(card).toContainText('吹牛扑克');
  await expect(card).toContainText('2–6 人');
  await expect(card).toContainText('AI 陪玩');
  await expect(card.getByTestId('game-status')).toHaveText(/在线|房间/);
  await card.click();
  await expect(page).toHaveURL(/\/bluff\/$/);
  await expect(page.getByTestId('nickname-input')).toBeVisible();
  // 游戏里能回到大厅
  await page.getByTestId('back-to-lobby').click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('h1')).toContainText('玩点什么');
});

test('快速加入：输入房间号进入对应房间', async ({ page, browser }) => {
  test.skip(LIVE, '线上只读');
  const host = await createBluffRoom(browser);
  await page.goto('/');
  await page.getByTestId('join-input').fill(host.code.toLowerCase());
  await page.getByTestId('join-submit').click();
  await expect(page).toHaveURL(new RegExp(`/bluff/room/${host.code}$`));
  await expect(page.getByTestId('room-code-input')).toHaveValue(host.code);
  // 完成加入，确认真的进了同一个房间（Socket.IO 走 /bluff/socket.io）
  await page.getByTestId('nickname-input').fill('访客');
  await page.getByTestId('join-room').click();
  await expect(page.getByTestId('room-code')).toHaveText(host.code);
  await expect(host.page.getByText('访客').first()).toBeVisible();
  await host.ctx.close();
});

test('快速加入：粘贴整条旧邀请链接也能用', async ({ page, browser }) => {
  test.skip(LIVE, '线上只读');
  const host = await createBluffRoom(browser);
  await page.goto('/');
  await page.getByTestId('join-input').fill(`https://playground.polaris-vi.org/room/${host.code}`);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/bluff/room/${host.code}$`));
  await host.ctx.close();
});

test('快速加入：房间不存在 / 格式错误给出提示', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('a.card[data-game="bluff"]')).toBeVisible();
  await page.getByTestId('join-input').fill('ZZZZZZ');
  await page.getByTestId('join-submit').click();
  await expect(page.locator('#join-msg')).toContainText('没有找到房间 ZZZZZZ');
  await expect(page).toHaveURL(/\/$/);
  await page.getByTestId('join-input').fill('12');
  await page.getByTestId('join-submit').click();
  await expect(page.locator('#join-msg')).toContainText('格式不对');
});

test('旧邀请链接 /room/XXXXXX 跳转到 /bluff/room/XXXXXX', async ({ page, browser, request }) => {
  const r = await request.get('/room/ABCDEF?from=old', { maxRedirects: 0 });
  expect(r.status()).toBe(302);
  expect(r.headers()['location']).toBe('/bluff/room/ABCDEF?from=old');
  if (LIVE) {
    await page.goto('/room/ABCDEF');
    await expect(page).toHaveURL(/\/bluff\/room\/ABCDEF$/);
    await expect(page.getByTestId('room-code-input')).toHaveValue('ABCDEF');
    return;
  }
  const host = await createBluffRoom(browser);
  await page.goto(`/room/${host.code}`);
  await expect(page).toHaveURL(new RegExp(`/bluff/room/${host.code}$`));
  await expect(page.getByTestId('room-code-input')).toHaveValue(host.code);
  await page.getByTestId('nickname-input').fill('老链接');
  await page.getByTestId('join-room').click();
  await expect(page.getByTestId('room-code')).toHaveText(host.code);
  await host.ctx.close();
});

test('维护中的游戏不可点击', async ({ page }) => {
  test.skip(LIVE, '线上没有维护中的测试游戏');
  await page.goto('/');
  const down = page.locator('.card[data-game="test-down"]');
  await expect(down).toBeVisible();
  await expect(down).toHaveAttribute('aria-disabled', 'true');
  await expect(down.getByTestId('game-status')).toHaveText('维护中');
  expect(await down.evaluate((el) => el.tagName)).toBe('DIV');
});

test('PWA：大厅与游戏各自注册 Service Worker，作用域不冲突', async ({ page, request }) => {
  const m = await (await request.get('/manifest.webmanifest')).json();
  expect(m.scope).toBe('/');
  const bm = await (await request.get('/bluff/manifest.webmanifest')).json();
  expect(bm.scope).toBe('/bluff/');
  for (const icon of m.icons) expect((await request.get(icon.src)).ok()).toBeTruthy();

  await page.goto('/');
  const lobbyScope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
  expect(new URL(lobbyScope).pathname).toBe('/');
  await page.goto('/bluff/');
  await expect(page.getByTestId('nickname-input')).toBeVisible();
  await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).map((r) => new URL(r.scope).pathname).sort().join(','))).toBe('/,/bluff/');
});

test('404 与健康检查', async ({ request }) => {
  const r = await request.get('/definitely-not-here', { headers: { accept: 'text/html' } });
  expect(r.status()).toBe(404);
  expect(await r.text()).toContain('回到游戏大厅');
  expect((await (await request.get('/bluff/healthz')).json()).ok).toBe(true);
  expect((await (await request.get('/healthz')).json()).ok).toBe(true);
  expect((await (await request.get('/lobby-api/healthz')).json()).ok).toBe(true);
});
