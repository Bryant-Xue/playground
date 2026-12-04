import { expect, test, type Browser, type Page } from '@playwright/test';

const SWIM = 'http://127.0.0.1:4173/swim/';
const PIG = 'http://127.0.0.1:4174/pig/';
const BELL = 'http://127.0.0.1:4175/bell/';

async function enter(page: Page, base: string, nickname: string): Promise<void> {
  await page.goto(base);
  // 第一次来自动弹出图文玩法说明
  await expect(page.getByTestId('tutorial')).toBeVisible();
  await page.getByTestId('tutorial-next').click();
  await page.getByTestId('tutorial-skip').click();
  await expect(page.getByTestId('tutorial')).toBeHidden();
  await page.getByTestId('nickname').fill(nickname);
}

async function createWithBots(page: Page, base: string, levels: string[]): Promise<string> {
  await enter(page, base, '房主');
  await page.getByTestId('create-room').click();
  const code = (await page.getByTestId('room-code-display').textContent())!.trim();
  for (const level of levels) {
    await page.getByTestId(`add-bot-${level}`).click();
    await expect(page.getByTestId('player-row')).toHaveCount(levels.indexOf(level) + 1);
  }
  return code;
}

/**
 * 在浏览器里实际算出一颗三维骰子的朝向（这个函数会被序列化后注入页面，不能引用外部变量）：
 *  up    = 桌面上朝上的那一面（只看立方体自身的旋转）
 *  front = 画面上最正对观众的那一面（连同镜头俯视角一起算）——玩家实际「读到」的点数
 */
function snapDie(die: Element): { up: number; front: number } {
  const cube = die.querySelector('.die3d-cube') as HTMLElement;
  const tilt = die.querySelector('.die3d-tilt') as HTMLElement;
  const cm = new DOMMatrix(getComputedStyle(cube).transform);
  const tm = new DOMMatrix(getComputedStyle(tilt).transform).multiply(cm);
  let up = 0;
  let front = 0;
  let minY = Infinity;
  let maxZ = -Infinity;
  for (const face of cube.querySelectorAll<HTMLElement>('[data-face]')) {
    const fm = new DOMMatrix(getComputedStyle(face).transform);
    const value = Number(face.dataset.face);
    const y = cm.multiply(fm).transformPoint(new DOMPoint(0, 0, 0)).y;
    const z = tm.multiply(fm).transformPoint(new DOMPoint(0, 0, 0)).z;
    if (y < minY) [minY, up] = [y, value];
    if (z > maxZ) [maxZ, front] = [z, value];
  }
  return { up, front };
}

interface Settle {
  rolled: number[];
  dice: { up: number; front: number }[];
}

/**
 * 盯住牌桌上的骰子：每当一掷完整停稳（data-settled 变化）的那一刻，同步记下服务端点数和每颗骰子的朝向。
 * 用 MutationObserver 是为了和「停稳」在同一个任务里取样——测试里电脑玩家思考时间被压得很短，晚一帧就可能已经开始下一掷。
 */
async function watchDice(page: Page): Promise<() => Promise<Settle[]>> {
  await page.evaluate(`(() => {
    const snapDie = ${snapDie.toString()};
    const box = document.querySelector('[data-testid=dice]');
    const out = (window.__settles = []);
    new MutationObserver(() => {
      const rolled = (box.getAttribute('data-settled') || '').split(':')[1];
      if (!rolled) return;
      out.push({ rolled: rolled.split(',').map(Number), dice: [...box.querySelectorAll('[data-die3d]')].map(snapDie) });
    }).observe(box, { attributes: true, attributeFilter: ['data-settled'] });
  })()`);
  return () => page.evaluate('window.__settles') as Promise<Settle[]>;
}

async function tutorialDice(page: Page): Promise<{ up: number; front: number }[]> {
  return page.evaluate(`[...document.querySelectorAll('[data-testid=tutorial] [data-die3d]')].map(${snapDie.toString()})`) as Promise<{ up: number; front: number }[]>;
}

/** 对局页整屏锁定：不能滚动，操作按钮都在视口内 */
async function expectLocked(page: Page, buttons: string[]): Promise<void> {
  const size = await page.evaluate(() => ({
    scroll: document.scrollingElement!.scrollHeight,
    inner: window.innerHeight,
    width: document.scrollingElement!.scrollWidth,
    innerW: window.innerWidth,
  }));
  expect(size.scroll).toBeLessThanOrEqual(size.inner + 1);
  expect(size.width).toBeLessThanOrEqual(size.innerW + 1);
  const vp = page.viewportSize()!;
  for (const id of buttons) {
    const box = await page.getByTestId(id).boundingBox();
    expect(box, id).not.toBeNull();
    expect(box!.y + box!.height).toBeLessThanOrEqual(vp.height + 1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(vp.width + 1);
  }
}

test.describe('游泳31', () => {
  test('和三档电脑玩家打完一整局', async ({ page }) => {
    await createWithBots(page, SWIM, ['easy', 'normal', 'hard']);
    await page.getByTestId('toggle-config').click();
    await page.getByRole('button', { name: '1', exact: true }).first().click(); // 每人 1 条命，打得快
    await page.getByTestId('start').click();
    await expect(page.getByTestId('game-page')).toBeVisible();
    await expect(page.getByTestId('hand').locator('[data-card]')).toHaveCount(3);
    await expectLocked(page, ['knock', 'pass', 'swap-all', 'hand', 'log-button']);

    // 真人：庄家就留牌，其余时候能换就按提示换一张，否则过
    let swapped = false;
    for (let i = 0; i < 600; i += 1) {
      if (await page.getByTestId('game-over').isVisible()) break;
      const keep = page.getByTestId('dealer-keep');
      const pass = page.getByTestId('pass');
      if (await keep.isVisible()) {
        await keep.click({ timeout: 1000 }).catch(() => {});
      } else if ((await pass.count()) && (await pass.isEnabled())) {
        if (!swapped) {
          await page.getByTestId('hand').locator('button').first().click({ timeout: 1000 }).catch(() => {});
          await page.getByTestId('middle').locator('button').first().click({ timeout: 1000 }).catch(() => {});
          swapped = true;
        } else {
          await pass.click({ timeout: 1000 }).catch(() => {});
        }
      }
      await page.waitForTimeout(200);
    }
    await expect(page.getByTestId('game-over')).toBeVisible({ timeout: 60_000 });
    // 左上角动作记录里有完整的对局过程
    await page.getByRole('button', { name: '看看牌桌' }).click();
    await page.getByTestId('log-button').click();
    await expect(page.getByTestId('log-list').getByText(/亮牌|凑到 31|火！/).first()).toBeVisible();
  });

  test('两名真人：邀请链接加入、只看到自己的手牌、聊天和道具、断线重连、房主离开解散', async ({ browser }) => {
    const host = await (await browser.newContext()).newPage();
    const guest = await (await browser.newContext()).newPage();
    const code = await createWithBots(host, SWIM, []);

    // 邀请链接落地页
    await guest.goto(`${SWIM}room/${code}`);
    await guest.getByTestId('tutorial-skip').click();
    await expect(guest.getByText(`朋友邀请你加入房间 ${code}`)).toBeVisible();
    await guest.getByTestId('nickname').fill('客人');
    await guest.getByTestId('join-room').click();
    await guest.getByTestId('ready').click();
    await host.getByTestId('start').click();
    await expect(host.getByTestId('hand').locator('[data-card]')).toHaveCount(3);
    await expect(guest.getByTestId('hand').locator('[data-card]')).toHaveCount(3);

    const hostCards = await host.getByTestId('hand').locator('[data-card]').evaluateAll((els) => els.map((e) => e.getAttribute('data-card')));
    const guestHtml = await guest.content();
    for (const id of hostCards) expect(guestHtml.includes(`data-card="${id}"`)).toBe(false);

    // 快捷语 → 对方头像旁出现气泡；扔道具
    // 点自己的头像 = 快捷语（与吹牛扑克相同）
    await host.getByTestId('seat-房主').getByRole('button').click();
    await host.getByRole('button', { name: '有点东西' }).click();
    await expect(guest.getByText('有点东西').first()).toBeVisible();
    await expect(host.getByText('有点东西').first()).toBeVisible();
    await guest.getByTestId('seat-房主').getByRole('button').click();
    await guest.getByTestId('gift-tomato').click();
    await host.getByTestId('log-button').click();
    await expect(host.getByTestId('log-list').getByText(/客人 朝 你 扔了/)).toBeVisible();
    await host.getByRole('button', { name: '关闭记录' }).click();

    // 刷新页面 = 断线重连：手牌不变
    const before = await guest.getByTestId('hand').locator('[data-card]').evaluateAll((els) => els.map((e) => e.getAttribute('data-card')).sort());
    await guest.reload();
    await expect(guest.getByTestId('hand').locator('[data-card]')).toHaveCount(3);
    const after = await guest.getByTestId('hand').locator('[data-card]').evaluateAll((els) => els.map((e) => e.getAttribute('data-card')).sort());
    const round = await guest.getByText(/第 \d+ 轮/).first().textContent();
    if (round?.includes('第 1 轮')) expect(after).toEqual(before);

    // 玩法说明随时可以再看
    await guest.getByTestId('rules').click();
    await expect(guest.getByTestId('tutorial')).toBeVisible();
    await guest.getByTestId('tutorial-skip').click();

    // 房主离开 → 房间解散
    await host.getByTestId('menu').click();
    await host.getByTestId('leave-game').click();
    await expect(guest.getByText('房间已关闭')).toBeVisible();
  });
});

test.describe('贪心猪', () => {
  test('和三档电脑玩家打完一整局', async ({ page }) => {
    await createWithBots(page, PIG, ['easy', 'normal', 'hard']);
    await page.getByTestId('toggle-config').click();
    await page.getByRole('button', { name: '50', exact: true }).click();
    await page.getByTestId('start').click();
    await expect(page.getByTestId('game-page')).toBeVisible();
    await expectLocked(page, ['roll', 'hold', 'log-button', 'dice']);
    for (let i = 0; i < 600; i += 1) {
      if (await page.getByTestId('game-over').isVisible()) break;
      const hold = page.getByTestId('hold');
      const total = Number((await page.getByTestId('turn-total').textContent())?.replace(/\D/g, '') || 0);
      if ((await hold.isEnabled()) && total >= 12) await hold.click({ timeout: 1500 }).catch(() => {});
      else if (await page.getByTestId('roll').isEnabled()) await page.getByTestId('roll').click({ timeout: 1500 }).catch(() => {});
      await page.waitForTimeout(200);
    }
    await expect(page.getByTestId('game-over')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('game-over').getByText(/分 · 爆了/).first()).toBeVisible();
    // 房主再来一局
    await page.getByTestId('play-again').click();
    await expect(page.getByTestId('game-over')).toBeHidden();
    await expect(page.getByTestId('roll')).toBeVisible();
  });

  for (const mode of ['单骰', '双骰'] as const) {
    test(`三维骰子（${mode}）：停稳后朝上的那一面就是掷出的点数`, async ({ page }) => {
      const count = mode === '双骰' ? 2 : 1;
      await createWithBots(page, PIG, ['normal']);
      if (count === 2) {
        await page.getByTestId('toggle-config').click();
        await page.getByRole('button', { name: /双骰/ }).click();
      }
      await page.getByTestId('start').click();
      await expect(page.getByTestId('dice').locator('[data-die3d]')).toHaveCount(count);
      const settles = await watchDice(page);
      // 自己一直掷（爆了就等电脑掷完）；自己和电脑每一次完整停稳的掷骰都会被记下来
      const seen = new Set<number>();
      let all: Settle[] = [];
      for (let i = 0; i < 400; i += 1) {
        all = await settles();
        for (const s of all) for (const d of s.rolled) seen.add(d);
        if (await page.getByTestId('game-over').isVisible()) break;
        if (all.length >= 12 && seen.has(1) && seen.size >= 5) break;
        if (await page.getByTestId('roll').isEnabled()) await page.getByTestId('roll').click({ timeout: 1500 }).catch(() => {});
        await page.waitForTimeout(150);
      }
      expect(all.length).toBeGreaterThanOrEqual(6);
      expect(seen.has(1), '至少看到过一次猪鼻子').toBe(true);
      for (const [i, s] of all.entries()) {
        expect(s.rolled).toHaveLength(count);
        expect(s.dice, `第 ${i + 1} 掷：服务端 ${s.rolled.join(' ')}，朝上 ${s.dice.map((d) => d.up).join(' ')}`).toEqual(
          s.rolled.map((value) => ({ up: value, front: value })),
        );
      }
    });
  }

  test('玩法说明里的三维骰子朝上的也是对应点数', async ({ page }) => {
    await page.goto(PIG);
    await expect(page.getByTestId('tutorial')).toBeVisible();
    const pages: number[][] = [];
    for (let i = 0; i < 6; i += 1) {
      const dice = await tutorialDice(page);
      for (const d of dice) expect(d.front).toBe(d.up);
      if (dice.length) pages.push(dice.map((d) => d.up));
      if (i < 5) await page.getByTestId('tutorial-next').click();
    }
    expect(pages).toEqual([[4, 6, 3], [1], [1, 5, 1, 1]]);
  });
});

test.describe('夜市抢铃', () => {
  test('和电脑玩家拼手速：翻牌、拍铃、整屏锁定', async ({ page, isMobile }) => {
    await createWithBots(page, BELL, ['easy', 'normal', 'hard']);
    await page.getByTestId('start').click();
    await expect(page.getByTestId('game-page')).toBeVisible();
    await expect(page.getByTestId('game-table').locator('[data-seat-id]')).toHaveCount(4);
    await expectLocked(page, ['bell', 'flip', 'log-button', 'game-table']);
    // 轮到自己就翻；看到有人拍中 / 拍错
    let rang = false;
    for (let i = 0; i < 200; i += 1) {
      if (await page.getByTestId('flip').isEnabled()) await page.getByTestId('flip').click({ timeout: 1500 }).catch(() => {});
      if (!rang && i === 20) {
        // 自己拍一次铃（手机点铃铛，电脑按空格）
        if (isMobile) await page.getByTestId('bell').dispatchEvent('pointerdown');
        else await page.keyboard.press('Space');
        rang = true;
      }
      const log = (await page.getByTestId('log-button').textContent()) ?? '';
      void log;
      if (rang && /🔔|❌/.test(log)) break;
      await page.waitForTimeout(250);
    }
    await page.getByTestId('log-button').click();
    await expect(page.getByTestId('log-list').getByText(/拍中对子|抢到了抢购|拍错了|老板眼皮底下/).first()).toBeVisible({ timeout: 30_000 });
  });
});

test('三款游戏的首页在大厅子路径下正常加载', async ({ browser }: { browser: Browser }) => {
  for (const base of [SWIM, PIG, BELL]) {
    const page = await (await browser.newContext()).newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(base);
    await expect(page.getByTestId('tutorial')).toBeVisible();
    expect(errors).toEqual([]);
    const href = await page.locator('link[rel=manifest]').getAttribute('href');
    const manifest = await (await page.request.get(new URL(href!, base).toString())).json();
    expect(manifest.scope).toBe(new URL(base).pathname);
  }
});
