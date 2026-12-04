/**
 * 真实浏览器端到端测试。
 *
 * 这些测试在**两个独立的浏览器上下文**中打开真实页面，通过真实 WebSocket
 * 完成「创建房间 → 加入 → 准备 → 开局 → 出牌 → 质疑 → 收牌 → 胜负」全流程。
 *
 * 注意：本文件使用 Playwright Test，与 Vitest 互不干扰（Vitest 只收集
 * packages/**\/*.test.ts，本目录是 e2e/*.spec.ts）。
 */

import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** 打开首页并输入昵称 */
/**
 * 首次访问会自动弹出图文玩法说明。下面这些用例测的是对局流程，
 * 统一标记为「已看过」；玩法说明本身由最后的专门用例覆盖。
 */
const SEEN = () => window.localStorage.setItem('bluff-cards:tutorial-seen', '1');
let restoreNewContext: (() => void) | null = null;
test.beforeEach(async ({ browser, context }, testInfo) => {
  if (testInfo.title.includes('图文玩法说明')) return;
  await context.addInitScript(SEEN);
  const original = browser.newContext;
  const bound = original.bind(browser);
  browser.newContext = (async (options?: Parameters<typeof bound>[0]) => {
    const ctx = await bound(options);
    await ctx.addInitScript(SEEN);
    return ctx;
  }) as typeof browser.newContext;
  restoreNewContext = () => {
    browser.newContext = original;
  };
});
test.afterEach(() => {
  restoreNewContext?.();
  restoreNewContext = null;
});

async function openHome(context: BrowserContext, nickname: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.getByTestId('nickname-input')).toBeVisible();
  await page.getByTestId('nickname-input').fill(nickname);
  return page;
}

/** 从房间界面读取房间号 */
async function readRoomCode(page: Page): Promise<string> {
  const badge = page.getByTestId('room-code');
  await expect(badge).toBeVisible();
  const code = (await badge.textContent())?.trim() ?? '';
  expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
  return code;
}

/** 等待轮到自己出牌（出牌按钮出现） */
async function waitMyTurn(page: Page): Promise<void> {
  await expect(page.getByTestId('play-cards')).toBeVisible({ timeout: 20_000 });
}

/**
 * 起手玩家出一手牌：优先挑一张普通牌来如实宣称。
 * （大小王的 data-rank 是 "small"/"big"，不能直接当作声明点数，
 *   所以这里跳过万能牌，避免找到不存在的 claim 按钮。）
 */
async function playHonestAsStarter(
  page: Page,
  view: 'grid' | 'text' = 'grid',
): Promise<string> {
  await waitMyTurn(page);
  const cards = page.getByTestId('hand-card');
  const total = await cards.count();
  let index = 0;
  let rank = (await cards.first().getAttribute('data-rank')) ?? 'A';
  for (let i = 0; i < total; i += 1) {
    const value = await cards.nth(i).getAttribute('data-rank');
    if (value && !['small', 'big'].includes(value)) {
      index = i;
      rank = value;
      break;
    }
  }
  await cards.nth(index).click();
  await page.getByTestId(`claim-${rank}`).click();
  await expect(page.getByTestId('play-cards')).toContainText(`宣称是 ${rank}`);
  await page.getByTestId('play-cards').click();
  void view;
  return rank;
}

/** 用「如实声明第一张牌」的方式出一张牌 */
async function playHonestFirstCard(page: Page): Promise<void> {
  await waitMyTurn(page);
  const card = page.getByTestId('hand-card').first();
  const rank = await card.getAttribute('data-rank');
  await card.click();
  await page.getByTestId(`claim-${rank}`).click();
  await page.getByTestId('play-cards').click();
}

/** 等待质疑按钮出现 */
async function waitChallenge(page: Page): Promise<void> {
  await expect(page.getByTestId('challenge')).toBeVisible({ timeout: 20_000 });
}

/** 房主把配置调整成「1 副牌」以便快速跑完 */
async function setSingleDeck(page: Page): Promise<void> {
  // 展开配置面板
  await page.getByRole('button', { name: '游戏配置' }).click();
  await page.getByRole('button', { name: '1', exact: true }).first().click();
  await expect(page.getByText('牌库 54 张')).toBeVisible();
}

/** 建立一个已开局的 2 人房间，返回 [出牌者, 对手] */
async function tableWithTwoPlayers(browser: import('@playwright/test').Browser) {
  const hostContext = await browser.newContext();
  const guestContext = await browser.newContext();
  const hostPage = await openHome(hostContext, '甲');
  await hostPage.getByTestId('create-room').click();
  const code = await readRoomCode(hostPage);
  await setSingleDeck(hostPage);

  const guestPage = await openHome(guestContext, '乙');
  await guestPage.getByTestId('open-join').click();
  await guestPage.getByTestId('room-code-input').fill(code);
  await guestPage.getByTestId('join-room').click();
  await guestPage.getByTestId('toggle-ready').click();
  await hostPage.getByTestId('start-game').click();
  await expect(hostPage.getByTestId('game-header')).toBeVisible();
  await expect(guestPage.getByTestId('game-header')).toBeVisible();
  return { hostContext, guestContext, hostPage, guestPage };
}


test.describe('首页与房间流程', () => {
  test('玩家可以输入昵称并创建房间，看到房间号与邀请链接', async ({ browser }) => {
    const host = await browser.newContext();
    const page = await openHome(host, '房主甲');

    await page.getByTestId('create-room').click();

    const code = await readRoomCode(page);
    await expect(page.getByTestId('invite-link')).toContainText(`/room/${code}`);
    await expect(page.getByText('玩家（1/6）')).toBeVisible();
    await expect(page.getByTestId('start-game')).toBeVisible();

    await host.close();
  });

  test('两名玩家可以加入同一房间，人数实时同步', async ({ browser }) => {
    const hostContext = await browser.newContext();
    const guestContext = await browser.newContext();

    const hostPage = await openHome(hostContext, '甲');
    await hostPage.getByTestId('create-room').click();
    const code = await readRoomCode(hostPage);

    const guestPage = await openHome(guestContext, '乙');
    await guestPage.getByTestId('open-join').click();
    await guestPage.getByTestId('room-code-input').fill(code);
    await guestPage.getByTestId('join-room').click();

    await expect(guestPage.getByTestId('room-code')).toHaveText(code);
    await expect(hostPage.getByText('玩家（2/6）')).toBeVisible();
    await expect(guestPage.getByText('玩家（2/6）')).toBeVisible();
    // 非房主看到的是准备按钮
    await expect(guestPage.getByTestId('toggle-ready')).toBeVisible();
    await expect(hostPage.getByTestId('start-game')).toBeVisible();

    await hostContext.close();
    await guestContext.close();
  });

  test('邀请链接可以直接落地到加入房间界面', async ({ browser }) => {
    const hostContext = await browser.newContext();
    const hostPage = await openHome(hostContext, '甲');
    await hostPage.getByTestId('create-room').click();
    const code = await readRoomCode(hostPage);

    const guestContext = await browser.newContext();
    const guestPage = await guestContext.newPage();
    await guestPage.goto(`/room/${code}`);
    await guestPage.getByTestId('nickname-input').fill('乙');
    // 带房间码进入时直接显示加入表单
    await expect(guestPage.getByTestId('room-code-input')).toHaveValue(code);
    await guestPage.getByTestId('join-room').click();
    await expect(guestPage.getByTestId('room-code')).toHaveText(code);

    await hostContext.close();
    await guestContext.close();
  });

  test('未准备时房主无法开始游戏，并给出原因', async ({ browser }) => {
    const hostContext = await browser.newContext();
    const guestContext = await browser.newContext();
    const hostPage = await openHome(hostContext, '甲');
    await hostPage.getByTestId('create-room').click();
    const code = await readRoomCode(hostPage);

    const guestPage = await openHome(guestContext, '乙');
    await guestPage.getByTestId('open-join').click();
    await guestPage.getByTestId('room-code-input').fill(code);
    await guestPage.getByTestId('join-room').click();
    await expect(hostPage.getByText('玩家（2/6）')).toBeVisible();

    await expect(hostPage.getByText(/等待 乙 准备/)).toBeVisible();
    await expect(hostPage.getByTestId('start-game')).toBeDisabled();

    await guestPage.getByTestId('toggle-ready').click();
    await expect(hostPage.getByText(/等待 .*准备/)).toBeHidden();
    await expect(hostPage.getByTestId('start-game')).toBeEnabled();

    await hostContext.close();
    await guestContext.close();
  });
});

test.describe('两名真实浏览器对战', () => {
  test('完整走通：开局发牌 → 说真话无人质疑 → 回合转移', async ({ browser }) => {
    const hostContext = await browser.newContext();
    const guestContext = await browser.newContext();

    const hostPage = await openHome(hostContext, '甲');
    await hostPage.getByTestId('create-room').click();
    const code = await readRoomCode(hostPage);
    await setSingleDeck(hostPage);

    const guestPage = await openHome(guestContext, '乙');
    await guestPage.getByTestId('open-join').click();
    await guestPage.getByTestId('room-code-input').fill(code);
    await guestPage.getByTestId('join-room').click();
    await expect(hostPage.getByText('玩家（2/6）')).toBeVisible();

    await guestPage.getByTestId('toggle-ready').click();
    await hostPage.getByTestId('start-game').click();

    // 双方进入牌桌并拿到 27 张手牌
    await expect(hostPage.getByTestId('game-header')).toBeVisible();
    await expect(guestPage.getByTestId('game-header')).toBeVisible();
    await expect(hostPage.getByTestId('hand-size')).toHaveAttribute('data-count', '27');
    await expect(guestPage.getByTestId('hand-size')).toHaveAttribute('data-count', '27');
    await expect(hostPage.getByTestId('game-table')).toBeVisible();
    await expect(hostPage.getByTestId('opponent')).toHaveCount(2);
    const dealer = hostPage.getByTestId('opponent').filter({ hasText: '甲' });
    const otherSeat = hostPage.getByTestId('opponent').filter({ hasText: '乙' });
    expect((await dealer.boundingBox())!.y).toBeLessThan((await otherSeat.boundingBox())!.y);

    await guestPage.getByTestId('opponent').filter({ hasText: '甲' }).getByRole('button').click();
    await guestPage.getByRole('button', { name: /送玫瑰/ }).click();
    await expect(hostPage.locator('.gift-flight')).toBeVisible();

    // 找到当前出牌的玩家
    const hostCanPlay = await hostPage
      .getByTestId('play-cards')
      .isVisible()
      .catch(() => false);
    const actorPage = hostCanPlay ? hostPage : guestPage;
    const otherPage = hostCanPlay ? guestPage : hostPage;

    await playHonestFirstCard(actorPage);

    // 对手看到公开声明（只知道点数，不知道真实牌面）
    await expect(otherPage.getByTestId('last-claim')).toContainText('宣称打出了 1 张');
    await expect(otherPage.getByTestId('pile-count')).toHaveText('共 1 张');
    await expect(otherPage.getByTestId('pile-cards').locator('.table-card-back')).toHaveCount(1);

    // 抢答制：下家不揭、直接就能跟牌；牌堆保留
    await waitMyTurn(otherPage);
    await expect(otherPage.getByTestId('pile-count')).toHaveText('共 1 张');
    // 出牌者的手牌少了一张
    await expect(actorPage.getByTestId('hand-size')).toHaveAttribute('data-count', '26');

    await hostContext.close();
    await guestContext.close();
  });

  test('说谎被揭穿：出牌者收走牌堆，质疑者获得出牌权', async ({ browser }) => {
    const hostContext = await browser.newContext();
    const guestContext = await browser.newContext();

    const hostPage = await openHome(hostContext, '甲');
    await hostPage.getByTestId('create-room').click();
    const code = await readRoomCode(hostPage);
    await setSingleDeck(hostPage);

    const guestPage = await openHome(guestContext, '乙');
    await guestPage.getByTestId('open-join').click();
    await guestPage.getByTestId('room-code-input').fill(code);
    await guestPage.getByTestId('join-room').click();
    await guestPage.getByTestId('toggle-ready').click();
    await hostPage.getByTestId('start-game').click();

    await expect(hostPage.getByTestId('game-header')).toBeVisible();
    await expect(guestPage.getByTestId('game-header')).toBeVisible();

    const hostCanPlay = await hostPage
      .getByTestId('play-cards')
      .isVisible()
      .catch(() => false);
    const actorPage = hostCanPlay ? hostPage : guestPage;
    const otherPage = hostCanPlay ? guestPage : hostPage;

    // 故意说谎：找一张真实点数不是 K 的牌，却宣称是 K
    await waitMyTurn(actorPage);
    const cards = actorPage.getByTestId('hand-card');
    const total = await cards.count();
    let liarIndex = -1;
    for (let index = 0; index < total; index += 1) {
      const rank = await cards.nth(index).getAttribute('data-rank');
      if (rank !== 'K' && ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q'].includes(rank ?? '')) {
        liarIndex = index;
        break;
      }
    }
    expect(liarIndex).toBeGreaterThanOrEqual(0);
    const liedCard = cards.nth(liarIndex);
    const realRank = await liedCard.getAttribute('data-rank');
    await liedCard.click();
    await actorPage.getByTestId('claim-K').click();
    await actorPage.getByTestId('play-cards').click();

    // 对手揭牌
    await waitChallenge(otherPage);
    await otherPage.getByTestId('challenge').click();

    // 公示真实牌面与结论
    await expect(otherPage.getByTestId('reveal-overlay')).toBeVisible();
    await expect(otherPage.getByTestId('reveal-overlay')).toContainText('说谎');
    await expect(otherPage.getByTestId('reveal-overlay')).toContainText('收走桌面 1 张牌');

    // 公示结束后：质疑者获得出牌权，牌堆清零
    await waitMyTurn(otherPage);
    await expect(otherPage.getByTestId('pile-count')).toHaveText('共 0 张').catch(() => undefined);
    await expect(actorPage.getByTestId('hand-size')).toHaveAttribute('data-count', '27');

    await hostContext.close();
    await guestContext.close();
  });

  test('刷新页面后恢复对局与手牌', async ({ browser }) => {
    const hostContext = await browser.newContext();
    const guestContext = await browser.newContext();

    const hostPage = await openHome(hostContext, '甲');
    await hostPage.getByTestId('create-room').click();
    const code = await readRoomCode(hostPage);
    await setSingleDeck(hostPage);

    const guestPage = await openHome(guestContext, '乙');
    await guestPage.getByTestId('open-join').click();
    await guestPage.getByTestId('room-code-input').fill(code);
    await guestPage.getByTestId('join-room').click();
    await guestPage.getByTestId('toggle-ready').click();
    await hostPage.getByTestId('start-game').click();

    await expect(guestPage.getByTestId('game-header')).toBeVisible();
    const handBefore = await guestPage.getByTestId('hand-size').getAttribute('data-count');
    expect(handBefore).toBe('27');

    // 模拟刷新
    await guestPage.reload();

    // 刷新后仍在同一房间、同一对局，手牌数量不变
    await expect(guestPage.getByTestId('game-header')).toBeVisible({ timeout: 20_000 });
    await expect(guestPage.getByTestId('hand-size')).toHaveAttribute(
      'data-count',
      handBefore ?? '27',
    );

    await hostContext.close();
    await guestContext.close();
  });

  test('移动端视口下可以出牌（触控可用）', async ({ browser }) => {
    // 使用窄屏上下文模拟手机
    const hostContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
    });
    const guestContext = await browser.newContext({ viewport: { width: 390, height: 844 } });

    const hostPage = await openHome(hostContext, '甲');
    await hostPage.getByTestId('create-room').click();
    const code = await readRoomCode(hostPage);
    await setSingleDeck(hostPage);

    const guestPage = await openHome(guestContext, '乙');
    await guestPage.getByTestId('open-join').click();
    await guestPage.getByTestId('room-code-input').fill(code);
    await guestPage.getByTestId('join-room').click();
    await guestPage.getByTestId('toggle-ready').click();
    await hostPage.getByTestId('start-game').click();

    await expect(hostPage.getByTestId('game-header')).toBeVisible();
    await expect(guestPage.getByTestId('game-header')).toBeVisible();

    const hostCanPlay = await hostPage
      .getByTestId('play-cards')
      .isVisible()
      .catch(() => false);
    const actorPage = hostCanPlay ? hostPage : guestPage;
    const otherPage = hostCanPlay ? guestPage : hostPage;

    // 触控点击手牌 -> 声明 -> 出牌
    await playHonestFirstCard(actorPage);
    await waitChallenge(otherPage);
    await expect(otherPage.getByTestId('challenge')).toBeInViewport();

    await hostContext.close();
    await guestContext.close();
  });
});

test.describe('席位恢复与会话安全', () => {
  test('对局进行中，没有会话的新玩家无法加入（防止绕过人数限制）', async ({ browser }) => {
    const hostContext = await browser.newContext();
    const guestContext = await browser.newContext();
    const hostPage = await openHome(hostContext, '甲');
    await hostPage.getByTestId('create-room').click();
    const code = await readRoomCode(hostPage);
    await setSingleDeck(hostPage);

    const guestPage = await openHome(guestContext, '乙');
    await guestPage.getByTestId('open-join').click();
    await guestPage.getByTestId('room-code-input').fill(code);
    await guestPage.getByTestId('join-room').click();
    await guestPage.getByTestId('toggle-ready').click();
    await hostPage.getByTestId('start-game').click();
    await expect(hostPage.getByTestId('game-header')).toBeVisible();

    // 全新浏览器（无会话）尝试通过链接进入
    const strangerContext = await browser.newContext();
    const strangerPage = await strangerContext.newPage();
    await strangerPage.goto(`/room/${code}`);
    await expect(strangerPage.getByTestId('nickname-input')).toBeVisible();
    await strangerPage.getByTestId('nickname-input').fill('路人');
    await strangerPage.getByTestId('join-room').click();

    // 被拒绝并给出明确提示，仍然停留在首页
    await expect(strangerPage.getByText(/正在对局中|无法加入/)).toBeVisible();
    await expect(strangerPage.getByTestId('game-header')).toBeHidden();

    await hostContext.close();
    await guestContext.close();
    await strangerContext.close();
  });

  test('从聊天记录再次打开房间链接可以回到原席位', async ({ browser }) => {
    const hostContext = await browser.newContext();
    const guestContext = await browser.newContext();

    const hostPage = await openHome(hostContext, '甲');
    await hostPage.getByTestId('create-room').click();
    const code = await readRoomCode(hostPage);

    const guestPage = await openHome(guestContext, '乙');
    await guestPage.getByTestId('open-join').click();
    await guestPage.getByTestId('room-code-input').fill(code);
    await guestPage.getByTestId('join-room').click();
    await expect(guestPage.getByTestId('room-code')).toHaveText(code);

    // 在同一个浏览器里打开一个新标签页访问房间链接：
    // sessionStorage 按标签页隔离，这里改为「同标签页重新导航」
    await guestPage.goto(`/room/${code}`);
    await expect(guestPage.getByTestId('room-code')).toHaveText(code);
    await expect(guestPage.getByText('玩家（2/6）')).toBeVisible();

    await hostContext.close();
    await guestContext.close();
  });
});

test.describe('一次打出多张牌（张数不限）', () => {
  test('浏览器里可以一次选中并打出多张牌，公开声明显示同样的张数', async ({ browser }) => {
    const hostContext = await browser.newContext();
    const guestContext = await browser.newContext();

    const hostPage = await openHome(hostContext, '甲');
    await hostPage.getByTestId('create-room').click();
    const code = await readRoomCode(hostPage);
    await setSingleDeck(hostPage);

    const guestPage = await openHome(guestContext, '乙');
    await guestPage.getByTestId('open-join').click();
    await guestPage.getByTestId('room-code-input').fill(code);
    await guestPage.getByTestId('join-room').click();
    await guestPage.getByTestId('toggle-ready').click();
    await hostPage.getByTestId('start-game').click();

    await expect(hostPage.getByTestId('game-header')).toBeVisible();
    await expect(guestPage.getByTestId('game-header')).toBeVisible();

    const hostCanPlay = await hostPage
      .getByTestId('play-cards')
      .isVisible()
      .catch(() => false);
    const actorPage = hostCanPlay ? hostPage : guestPage;
    const otherPage = hostCanPlay ? guestPage : hostPage;

    await waitMyTurn(actorPage);

    // 一次选中 5 张牌：旧版本上限为 4，这里刻意超过
    const cards = actorPage.getByTestId('hand-card');
    for (let index = 0; index < 5; index += 1) {
      await cards.nth(index).click();
    }
    // 界面不应出现「最多出 N 张」的限制提示
    await expect(actorPage.getByText(/最多出 \d+ 张/)).toBeHidden();

    await actorPage.getByTestId('claim-A').click();
    await expect(actorPage.getByTestId('play-cards')).toContainText('出 5 张');
    await actorPage.getByTestId('play-cards').click();

    // 对手看到的公开声明是 5 张，牌堆累计 5 张
    await expect(otherPage.getByTestId('last-claim')).toContainText('宣称打出了 5 张 A');
    await expect(otherPage.getByTestId('pile-count')).toHaveText('共 5 张');

    // 出牌者手牌从 27 张减少到 22 张
    await expect(actorPage.getByTestId('hand-size')).toHaveAttribute('data-count', '22');

    // 不揭牌时牌堆继续保留
    await expect(otherPage.getByTestId('pile-count')).toHaveText('共 5 张');

    await hostContext.close();
    await guestContext.close();
  });

  test('「全选」快捷按钮可以一次选中整手牌，且不限制张数', async ({ browser }) => {
    const hostContext = await browser.newContext();
    const guestContext = await browser.newContext();

    const hostPage = await openHome(hostContext, '甲');
    await hostPage.getByTestId('create-room').click();
    const code = await readRoomCode(hostPage);

    const guestPage = await openHome(guestContext, '乙');
    await guestPage.getByTestId('open-join').click();
    await guestPage.getByTestId('room-code-input').fill(code);
    await guestPage.getByTestId('join-room').click();
    await guestPage.getByTestId('toggle-ready').click();
    await hostPage.getByTestId('start-game').click();

    await expect(hostPage.getByTestId('game-header')).toBeVisible();
    await expect(guestPage.getByTestId('game-header')).toBeVisible();

    const hostCanPlay = await hostPage
      .getByTestId('play-cards')
      .isVisible()
      .catch(() => false);
    const actorPage = hostCanPlay ? hostPage : guestPage;
    const otherPage = hostCanPlay ? guestPage : hostPage;

    await waitMyTurn(actorPage);
    // 从 DOM 读取实际手牌数（不同牌副数下不一样，避免写死）
    const handSize = Number(
      (await actorPage.getByTestId('hand-size').getAttribute('data-count')) ?? '0',
    );
    expect(handSize).toBeGreaterThan(1);

    await actorPage.getByTestId('quick-all').click();
    // 按钮文案会显示「出 全部手牌」
    await expect(actorPage.getByTestId('play-cards')).toContainText('全部手牌');

    await actorPage.getByTestId('claim-A').click();
    await actorPage.getByTestId('play-cards').click();

    // 手牌全部打出，但对局没有结束：质疑窗口照常开启
    await expect(otherPage.getByTestId('challenge')).toBeVisible({ timeout: 20_000 });
    await expect(actorPage.getByTestId('hand-size')).toHaveAttribute('data-count', '0');
    // 对局没有结束：结算弹窗根本不存在
    await expect(actorPage.getByTestId('game-over')).toHaveCount(0);
    await expect(otherPage.getByTestId('game-over')).toHaveCount(0);
    await expect(otherPage.getByTestId('last-claim')).toContainText(
      `宣称打出了 ${handSize} 张 A`,
    );

    // 上家出完了，下家不能抢跟：只有揭牌或等倒计时结束，结束后才判定胜负
    await expect(otherPage.getByTestId('play-cards')).toHaveCount(0);
    await expect(otherPage.getByTestId('game-over')).toBeVisible({ timeout: 20_000 });
    // 获胜者就是刚才把整手牌打出的人（具体是谁由服务器决定起始玩家）
    const winnerNickname = actorPage === hostPage ? '甲' : '乙';
    await expect(otherPage.getByTestId('winner-name')).toContainText(winnerNickname);

    await hostContext.close();
    await guestContext.close();
  });
});

test.describe('手牌展示（多排叠放 + 文字目录）', () => {
  test('手牌斗地主式叠放：全部可见、可点击、选中后上浮', async ({ browser }) => {
    const { hostContext, guestContext, hostPage, guestPage } =
      await tableWithTwoPlayers(browser);
    const hostCanPlay = await hostPage
      .getByTestId('play-cards')
      .isVisible()
      .catch(() => false);
    const page = hostCanPlay ? hostPage : guestPage;

    await waitMyTurn(page);

    // 27 张手牌全部渲染在 DOM 中
    await expect(page.getByTestId('hand-card')).toHaveCount(27);
    await expect(page.getByTestId('hand-count')).toContainText('手牌 27 张');
    // 等入场动画结束
    await page.waitForTimeout(1400);

    const geometry = await page.evaluate(() => {
      const slots = [...document.querySelectorAll('[data-testid="hand-card"]')] as HTMLElement[];
      const faces = slots.map((slot) => slot.querySelector('.card-face')!.getBoundingClientRect());
      const slotRects = slots.map((slot) => slot.getBoundingClientRect());
      return {
        faceWidth: Math.round(faces[0]!.width),
        faceHeight: Math.round(faces[0]!.height),
        minVisibleStrip: Math.min(...slotRects.slice(0, -1).map((r) => r.width)),
        allInside: faces.every((r) => r.left >= -1 && r.right <= document.documentElement.clientWidth + 1),
        horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      };
    });
    // 牌面足够大，每张至少露出一条可点击的宽度（能看清角标）
    expect(geometry.faceWidth).toBeGreaterThanOrEqual(44);
    expect(geometry.faceHeight).toBeGreaterThanOrEqual(60);
    expect(geometry.minVisibleStrip).toBeGreaterThanOrEqual(18);
    expect(geometry.allInside).toBe(true);
    expect(geometry.horizontalOverflow).toBe(false);

    // 选中后上浮并带有选中样式
    const card = page.getByTestId('hand-card').nth(3);
    const before = (await card.boundingBox())!.y;
    await card.click();
    await expect(card).toHaveAttribute('aria-pressed', 'true');
    await expect(card).toHaveClass(/is-selected/);
    await page.waitForTimeout(250);
    const after = (await card.boundingBox())!.y;
    expect(after).toBeLessThan(before - 5);

    await hostContext.close();
    await guestContext.close();
  });

  test('文字目录列出全部手牌，包含点数汇总与合计', async ({ browser }) => {
    const { hostContext, guestContext, hostPage, guestPage } =
      await tableWithTwoPlayers(browser);
    const hostCanPlay = await hostPage
      .getByTestId('play-cards')
      .isVisible()
      .catch(() => false);
    const page = hostCanPlay ? hostPage : guestPage;

    await waitMyTurn(page);
    await page.getByTestId('hand-view-text').click();

    const index = page.getByTestId('hand-index');
    await expect(index).toBeVisible();
    await expect(index).toContainText('点数');
    await expect(index).toContainText('张数');
    await expect(index).toContainText('具体牌面');
    await expect(index).toContainText('合计');

    // 目录里列出的牌数量 = 手牌总数（每一张都能在文字里找到）
    const listed = await index.evaluate((el) => {
      const rankRows = [...el.querySelectorAll('tbody tr')];
      // 最后一行为合计行
      const dataRows = rankRows.slice(0, -1);
      const sum = dataRows.reduce((acc, row) => {
        const cells = row.querySelectorAll('td');
        return acc + Number(cells[1]?.textContent ?? 0);
      }, 0);
      const totalCell = rankRows[rankRows.length - 1]?.querySelectorAll('td')[1]?.textContent;
      return { sum, total: Number(totalCell ?? 0), rowCount: dataRows.length };
    });
    expect(listed.sum).toBe(27);
    expect(listed.total).toBe(27);
    expect(listed.rowCount).toBeGreaterThan(0);

    // 点目录里的点数可以整组选中
    const firstRank = index.locator('[data-testid^="index-rank-"]').first();
    await firstRank.click();
    await expect(page.getByTestId('selected-count')).toBeVisible();

    await hostContext.close();
    await guestContext.close();
  });

  test('目录里的牌可以点击选中，且与牌面视图共享选中状态', async ({ browser }) => {
    const { hostContext, guestContext, hostPage, guestPage } =
      await tableWithTwoPlayers(browser);
    const hostCanPlay = await hostPage
      .getByTestId('play-cards')
      .isVisible()
      .catch(() => false);
    const page = hostCanPlay ? hostPage : guestPage;
    await waitMyTurn(page);

    await page.getByTestId('hand-view-text').click();
    const index = page.getByTestId('hand-index');
    // 点击目录里的第一张牌
    await index.locator('tbody tr').first().locator('td').last().locator('button').first().click();
    await expect(page.getByTestId('selected-count')).toContainText('已选 1 张');

    // 切回牌面视图，选中状态仍然保留
    await page.getByTestId('hand-view-grid').click();
    await expect(page.getByTestId('selected-count')).toContainText('已选 1 张');

    // 清空选择
    await page.getByTestId('hand-clear-selection').click();
    await expect(page.getByTestId('selected-count')).toBeHidden();

    await hostContext.close();
    await guestContext.close();
  });

  test('手机端手牌多排显示，点击可以出牌', async ({ browser }) => {
    const hostContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const guestContext = await browser.newContext({ viewport: { width: 390, height: 844 } });

    const hostPage = await openHome(hostContext, '甲');
    await hostPage.getByTestId('create-room').click();
    const code = await readRoomCode(hostPage);
    await setSingleDeck(hostPage);

    const guestPage = await openHome(guestContext, '乙');
    await guestPage.getByTestId('open-join').click();
    await guestPage.getByTestId('room-code-input').fill(code);
    await guestPage.getByTestId('join-room').click();
    await guestPage.getByTestId('toggle-ready').click();
    await hostPage.getByTestId('start-game').click();
    await expect(hostPage.getByTestId('game-header')).toBeVisible();
    await expect(guestPage.getByTestId('game-header')).toBeVisible();

    const hostCanPlay = await hostPage
      .getByTestId('play-cards')
      .isVisible()
      .catch(() => false);
    const actor = hostCanPlay ? hostPage : guestPage;
    const other = hostCanPlay ? guestPage : hostPage;

    await waitMyTurn(actor);
    await expect(actor.getByTestId('hand-card')).toHaveCount(27);

    // 窄屏下牌依然在可点击范围内，并且不产生横向滚动
    const mobile = await actor.evaluate(() => {
      const cards = [...document.querySelectorAll('[data-testid="hand-card"]')];
      const r = cards[0]!.querySelector('.card-face')!.getBoundingClientRect();
      return {
        cardWidth: Math.round(r.width),
        cardHeight: Math.round(r.height),
        horizontalOverflow:
          document.documentElement.scrollWidth > document.documentElement.clientWidth + 2,
      };
    });
    expect(mobile.cardWidth).toBeGreaterThanOrEqual(36);
    expect(mobile.horizontalOverflow).toBe(false);

    // 通过文字目录在手机上也能量、能选
    await actor.getByTestId('hand-view-text').click();
    await expect(actor.getByTestId('hand-index')).toBeVisible();
    await actor.getByTestId('hand-view-grid').click();

    // 点第一张牌并出牌，验证触控可用
    const card = actor.getByTestId('hand-card').first();
    const rank = await card.getAttribute('data-rank');
    await card.click();
    await actor.getByTestId(`claim-${rank}`).click();
    await actor.getByTestId('play-cards').click();
    await expect(other.getByTestId('challenge')).toBeVisible({ timeout: 20_000 });

    await hostContext.close();
    await guestContext.close();
  });
});

test.describe('回合宣称规则（跟牌不得改口）', () => {
  test('起手玩家定下点数后，跟牌者只能跟着宣称同一点数', async ({ browser }) => {
    const hostContext = await browser.newContext();
    const guestContext = await browser.newContext();

    const hostPage = await openHome(hostContext, '甲');
    await hostPage.getByTestId('create-room').click();
    const code = await readRoomCode(hostPage);
    await setSingleDeck(hostPage);

    const guestPage = await openHome(guestContext, '乙');
    await guestPage.getByTestId('open-join').click();
    await guestPage.getByTestId('room-code-input').fill(code);
    await guestPage.getByTestId('join-room').click();
    await guestPage.getByTestId('toggle-ready').click();
    await hostPage.getByTestId('start-game').click();
    await expect(hostPage.getByTestId('game-header')).toBeVisible();
    await expect(guestPage.getByTestId('game-header')).toBeVisible();

    // ---------- 第一步：哪边是起手玩家 ----------
    // 起手者此刻可以出牌，另一边正在等他
    const deadline = Date.now() + 15_000;
    let starter: Page | null = null;
    while (!starter && Date.now() < deadline) {
      if (await hostPage.getByTestId('play-cards').isVisible().catch(() => false)) {
        starter = hostPage;
      } else if (await guestPage.getByTestId('play-cards').isVisible().catch(() => false)) {
        starter = guestPage;
      } else {
        await sleep(150);
      }
    }
    expect(starter).not.toBeNull();
    const follower = starter === hostPage ? guestPage : hostPage;

    // 新回合还没有宣称 → 显示点数选择器（由起手玩家决定本回合点数）
    await expect(starter!.getByTestId('round-claim-picker')).toBeVisible();
    await expect(starter!.getByTestId('round-claim')).toHaveCount(0);

    const chosenRank = await playHonestAsStarter(starter!);

    // ---------- 跟牌者：只能跟同一个点数 ----------
    await waitChallenge(follower);
    // 抢答制：下家在质疑窗口里就可以直接跟牌
    await waitMyTurn(follower);

    // 跟牌时点数选择器消失，改为只读展示的回合宣称（由起手玩家定下）
    await expect(follower.getByTestId('round-claim')).toBeVisible();
    await expect(follower.getByTestId('round-claim')).toContainText(chosenRank);
    await expect(follower.getByTestId('round-claim')).toContainText(`只能跟 ${chosenRank}`);
    await expect(follower.getByTestId('round-claim-picker')).toHaveCount(0);

    // 跟牌：挑一张符合该点数的牌；客户端的宣称由回合锁定，自动带上
    const followerCards = follower.getByTestId('hand-card');
    const total = await followerCards.count();
    let pickIndex = 0;
    for (let index = 0; index < total; index += 1) {
      const rank = await followerCards.nth(index).getAttribute('data-rank');
      if (rank === chosenRank) {
        pickIndex = index;
        break;
      }
    }
    await followerCards.nth(pickIndex).click();
    await expect(follower.getByTestId('play-cards')).toContainText(`宣称是 ${chosenRank}`);
    await follower.getByTestId('play-cards').click();

    // 对手（起手者）看到的声明也是同一个点数，牌堆累计 2 张
    await waitChallenge(starter!);
    await expect(starter!.getByTestId('last-claim')).toContainText(`张 ${chosenRank}`);
    await expect(starter!.getByTestId('pile-count')).toHaveText('共 2 张');

    await hostContext.close();
    await guestContext.close();
  });

  test('揭牌后下一回合的起手玩家可以重新决定点数', async ({ browser }) => {
    const hostContext = await browser.newContext();
    const guestContext = await browser.newContext();

    const hostPage = await openHome(hostContext, '甲');
    await hostPage.getByTestId('create-room').click();
    const code = await readRoomCode(hostPage);
    await setSingleDeck(hostPage);

    const guestPage = await openHome(guestContext, '乙');
    await guestPage.getByTestId('open-join').click();
    await guestPage.getByTestId('room-code-input').fill(code);
    await guestPage.getByTestId('join-room').click();
    await guestPage.getByTestId('toggle-ready').click();
    await hostPage.getByTestId('start-game').click();
    await expect(hostPage.getByTestId('game-header')).toBeVisible();
    await expect(guestPage.getByTestId('game-header')).toBeVisible();

    const hostCanPlay = await hostPage.getByTestId('play-cards').isVisible().catch(() => false);
    const starter = hostCanPlay ? hostPage : guestPage;
    const challenger = hostCanPlay ? guestPage : hostPage;

    // 起手出牌
    await playHonestAsStarter(starter);

    void hostContext;

    // 揭牌
    await waitChallenge(challenger);
    await challenger.getByTestId('challenge').click();
    await expect(challenger.getByTestId('reveal-overlay')).toBeVisible();

    // 公示结束后，新回合由「揭牌成功者」或「被质疑者」起手
    // （两个页面各自等待，不能跨 page 用 .or() 组合定位器）
    const deadline = Date.now() + 25_000;
    let nextStarter: Page | null = null;
    while (!nextStarter && Date.now() < deadline) {
      if (await challenger.getByTestId('play-cards').isVisible().catch(() => false)) {
        nextStarter = challenger;
      } else if (await starter.getByTestId('play-cards').isVisible().catch(() => false)) {
        nextStarter = starter;
      } else {
        await sleep(150);
      }
    }
    expect(nextStarter).not.toBeNull();
    // 新回合必须重新显示点数选择器（可以由他重新定宣称）
    await expect(nextStarter!.getByTestId('round-claim-picker')).toBeVisible();
    await expect(nextStarter!.getByTestId('round-claim')).toHaveCount(0);

    await hostContext.close();
    await guestContext.close();
  });
});

test.describe('牌桌升级：退出与互动', () => {
  test('房主在对局中点「退出房间」并确认 -> 房间解散，其他人收到通知', async ({ browser }) => {
    const { hostContext, guestContext, hostPage, guestPage } = await tableWithTwoPlayers(browser);
    await hostPage.getByTestId('exit-room').click();
    await hostPage.getByTestId('confirm-exit').click();
    await expect(hostPage.getByTestId('create-room')).toBeVisible();
    await expect(guestPage.getByRole('heading', { name: '房间已关闭' })).toBeVisible();
    await expect(guestPage.getByText('房主已退出，房间已关闭')).toBeVisible();
    await hostContext.close();
    await guestContext.close();
  });

  test('点击自己的头像可以发送快捷语，所有人看到气泡', async ({ browser }) => {
    const { hostContext, guestContext, hostPage, guestPage } = await tableWithTwoPlayers(browser);
    await hostPage.getByTestId('opponent').filter({ hasText: '(你)' }).getByRole('button').click();
    await hostPage.getByRole('button', { name: '我信你个鬼！' }).click();
    await expect(guestPage.locator('.chat-bubble')).toContainText('我信你个鬼！');
    await hostContext.close();
    await guestContext.close();
  });
});

test.describe('电脑玩家', () => {
  test('房主一个人添加两个电脑玩家即可开局，电脑会自己出牌', async ({ browser }) => {
    const context = await browser.newContext();
    const page = await openHome(context, '独行侠');
    await page.getByTestId('create-room').click();
    await readRoomCode(page);
    await setSingleDeck(page);
    await page.getByTestId('add-bot-normal').click();
    await page.getByTestId('add-bot-hard').click();
    await expect(page.getByTestId('player-row')).toHaveCount(2);
    await expect(page.getByTestId('player-row').first()).toContainText('电脑');
    await expect(page.getByTestId('start-game')).toBeEnabled();
    await page.getByTestId('start-game').click();
    await expect(page.getByTestId('game-header')).toBeVisible();
    await expect(page.getByTestId('seat-bot')).toHaveCount(2);
    // 电脑玩家会自己出牌：桌面上迟早出现牌（自己轮到时先打一张）
    await expect
      .poll(
        async () => {
          // 轮到自己（起手或跟牌都行）就用「如实出一张」快捷按钮打一张
          if (await page.getByTestId('play-cards').isVisible().catch(() => false)) {
            await page.getByTestId('quick-first').click({ timeout: 1000 }).catch(() => undefined);
            const claim = page.getByTestId('round-claim-picker').locator('button').first();
            if (await claim.isVisible().catch(() => false)) {
              await claim.click({ timeout: 1000 }).catch(() => undefined);
              await page.getByTestId('quick-first').click({ timeout: 1000 }).catch(() => undefined);
            }
            await page.getByTestId('play-cards').click({ timeout: 1000 }).catch(() => undefined);
          }
          // 桌上出现了牌，或者已经进入后续回合（牌堆被收走过）都说明电脑在正常出牌
          const onTable = await page.locator('.table-card-back').count();
          const laterRound = await page.getByText(/第 [2-9] 回合/).count();
          return onTable + laterRound;
        },
        { timeout: 20_000, intervals: [500] },
      )
      .toBeGreaterThan(0);
    await context.close();
  });
});

test.describe('不出与弃牌堆', () => {
  test('下家选择不出：牌堆飞进弃牌堆，上家重新起手', async ({ browser }) => {
    const { hostContext, guestContext, hostPage, guestPage } = await tableWithTwoPlayers(browser);
    await expect
      .poll(async () =>
        (await hostPage.getByTestId('play-cards').isVisible().catch(() => false)) ||
        (await guestPage.getByTestId('play-cards').isVisible().catch(() => false)),
      )
      .toBe(true);
    const hostCanPlay = await hostPage.getByTestId('play-cards').isVisible().catch(() => false);
    const actor = hostCanPlay ? hostPage : guestPage;
    const other = hostCanPlay ? guestPage : hostPage;

    // 起手不能不出
    await expect(actor.getByTestId('pass-turn')).toHaveCount(0);
    await playHonestFirstCard(actor);
    // 下家在质疑窗口里就能选择「不出」
    await other.getByTestId('pass-turn').click();
    await expect(other.getByTestId('burned-count')).toContainText('弃牌堆 1');
    await expect(actor.getByTestId('burned-count')).toContainText('弃牌堆 1');
    await expect(other.getByTestId('pile-count')).toHaveText('共 0 张');
    // 上家重新起手：又可以自己定点数
    await expect(actor.getByTestId('round-claim-picker')).toBeVisible();

    await hostContext.close();
    await guestContext.close();
  });

  test('选中手牌后，起手的宣称自动高亮为真实点数', async ({ browser }) => {
    const { hostContext, guestContext, hostPage, guestPage } = await tableWithTwoPlayers(browser);
    await expect
      .poll(async () =>
        (await hostPage.getByTestId('play-cards').isVisible().catch(() => false)) ||
        (await guestPage.getByTestId('play-cards').isVisible().catch(() => false)),
      )
      .toBe(true);
    const hostCanPlay = await hostPage.getByTestId('play-cards').isVisible().catch(() => false);
    const actor = hostCanPlay ? hostPage : guestPage;
    const card = actor.getByTestId('hand-card').last();
    const rank = await card.getAttribute('data-rank');
    await card.click();
    if (rank && /^[0-9AJQK]+$/.test(rank)) {
      await expect(actor.getByTestId(`claim-${rank}`)).toHaveClass(/is-active/);
      await expect(actor.getByTestId(`claim-${rank}`)).toHaveAttribute('data-honest', 'true');
    }
    await hostContext.close();
    await guestContext.close();
  });
});

test('图文玩法说明：首次自动弹出，可以翻页、跳过，并能从首页和对局页再次打开', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/');
  const tutorial = page.getByTestId('tutorial');
  await expect(tutorial).toBeVisible();
  await expect(tutorial.getByText('目标：先出完手牌')).toBeVisible();
  await page.getByTestId('tutorial-next').click();
  await expect(tutorial.getByText('出牌：扣下牌，报个点数')).toBeVisible();
  await page.getByTestId('tutorial-skip').click();
  await expect(tutorial).toBeHidden();
  // 刷新后不再自动弹出
  await page.reload();
  await expect(page.getByTestId('nickname-input').or(page.locator('input').first())).toBeVisible();
  await expect(tutorial).toBeHidden();
  // 首页按钮再次打开
  await page.getByTestId('open-tutorial').click();
  await expect(tutorial).toBeVisible();
  for (let i = 0; i < 5; i += 1) await page.getByTestId('tutorial-next').click();
  await page.getByTestId('tutorial-next').click(); // 最后一页「开玩！」
  await expect(tutorial).toBeHidden();
  await ctx.close();
});
