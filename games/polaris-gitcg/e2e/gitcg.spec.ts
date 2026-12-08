import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GITCG_ROOT = path.resolve(HERE, '..');
const PLAYGROUND_ROOT = path.resolve(GITCG_ROOT, '../..');
const LOBBY_PUBLIC = path.join(PLAYGROUND_ROOT, 'lobby/public');
const SCREENSHOTS_DIR = path.join(GITCG_ROOT, 'docs/screenshots');

const PORT_GITCG = 14405;
const PORT_LOBBY = 14410;
const PORT_PROXY = 14480;
const PROXY_ORIGIN = `http://127.0.0.1:${PORT_PROXY}`;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.webmanifest': 'application/manifest+json',
};

async function waitForHttp(url: string, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function stopChild(child: ChildProcess | undefined): Promise<void> {
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  await new Promise<void>((resolve) => {
    const t = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      resolve();
    }, 3000);
    child.once('exit', () => {
      clearTimeout(t);
      resolve();
    });
  });
}

function startReverseProxy(): http.Server {
  const server = http.createServer(async (req, res) => {
    const urlPath = (req.url ?? '/').split('?')[0]!;
    if (urlPath === '/gitcg') {
      res.writeHead(308, { Location: '/gitcg/' });
      res.end();
      return;
    }

    const forwardHttp = (targetPort: number, targetPath: string) => {
      const headers = { ...req.headers, host: `127.0.0.1:${targetPort}` };
      const proxyReq = http.request(
        {
          hostname: '127.0.0.1',
          port: targetPort,
          path: targetPath,
          method: req.method,
          headers,
        },
        (proxyRes) => {
          res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
          proxyRes.pipe(res);
        },
      );
      proxyReq.on('error', () => {
        if (!res.headersSent) res.writeHead(502);
        res.end('Bad Gateway');
      });
      req.pipe(proxyReq);
    };

    if (urlPath.startsWith('/gitcg/')) {
      forwardHttp(PORT_GITCG, (req.url ?? '/gitcg/').slice('/gitcg'.length) || '/');
      return;
    }
    if (urlPath.startsWith('/lobby-api/')) {
      forwardHttp(PORT_LOBBY, req.url ?? '/lobby-api/healthz');
      return;
    }

    const safeRel = path.normalize(urlPath === '/' ? 'index.html' : urlPath.slice(1)).replace(/^(\.\.[/\\])+/, '');
    const filePath = path.join(LOBBY_PUBLIC, safeRel);
    try {
      const data = await fs.readFile(filePath);
      const ext = path.extname(filePath);
      res.writeHead(200, { 'content-type': MIME[ext] ?? 'application/octet-stream' });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end('Not Found');
    }
  });

  server.on('upgrade', (req, socket, head) => {
    const rawUrl = req.url ?? '/';
    const stripped = rawUrl.startsWith('/gitcg/') ? rawUrl.slice('/gitcg'.length) : rawUrl;
    const upstream = net.connect(PORT_GITCG, '127.0.0.1', () => {
      const headerLines = [`${req.method} ${stripped} HTTP/${req.httpVersion}`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const k = req.rawHeaders[i]!;
        const v = k.toLowerCase() === 'host' ? `127.0.0.1:${PORT_GITCG}` : req.rawHeaders[i + 1]!;
        headerLines.push(`${k}: ${v}`);
      }
      upstream.write(`${headerLines.join('\r\n')}\r\n\r\n`);
      if (head.length > 0) upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
    upstream.on('error', () => socket.destroy());
    socket.on('error', () => upstream.destroy());
  });

  return server;
}

async function attachOfflineGuard(ctx: BrowserContext, externalRequests: string[]): Promise<void> {
  await ctx.route('**/*', async (route) => {
    const reqUrl = route.request().url();
    if (reqUrl.startsWith(PROXY_ORIGIN) || reqUrl.startsWith('data:') || reqUrl.startsWith('blob:')) {
      await route.continue();
      return;
    }
    externalRequests.push(reqUrl);
    await route.abort('blockedbyclient');
  });
}

async function completeOpeningPhases(p1: Page, p2: Page): Promise<void> {
  await Promise.all([
    p1.getByRole('button', { name: /确认换牌/ }).click(),
    p2.getByRole('button', { name: /确认换牌/ }).click(),
  ]);

  await Promise.all([
    p1.locator('[data-testid^="char-card-p0-"]', { hasText: '点击设为出战' }).first().click(),
    p2.locator('[data-testid^="char-card-p1-"]', { hasText: '点击设为出战' }).first().click(),
  ]);

  await Promise.all([
    p1.getByRole('button', { name: /确认重投/ }).click(),
    p2.getByRole('button', { name: /确认重投/ }).click(),
  ]);
}

test('双人真实浏览器通过反向代理完全离线体验七圣召唤 v7.1.0 Alpha 全流程', async ({ browser }) => {
  await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  const rawGames = JSON.parse(await fs.readFile(path.join(PLAYGROUND_ROOT, 'lobby/games.json'), 'utf8'));
  rawGames.games = rawGames.games.map((g: { id: string; health?: { url: string }; room?: { lookup: string } }) =>
    g.id === 'gitcg'
      ? {
          ...g,
          health: { url: `http://127.0.0.1:${PORT_GITCG}/healthz`, roomsField: 'rooms' },
          room: { ...g.room, lookup: `http://127.0.0.1:${PORT_GITCG}/api/room/{code}` },
        }
      : g,
  );
  const tmpLobbyCfg = path.join(HERE, '.tmp-lobby-games.json');
  await fs.writeFile(tmpLobbyCfg, JSON.stringify(rawGames, null, 2));

  let gitcgProc: ChildProcess | undefined;
  let lobbyProc: ChildProcess | undefined;
  let proxyServer: http.Server | undefined;
  const externalRequests: string[] = [];

  try {
    gitcgProc = spawn(process.execPath, [path.join(GITCG_ROOT, 'packages/server/dist/index.js')], {
      cwd: GITCG_ROOT,
      env: {
        ...process.env,
        PORT: String(PORT_GITCG),
        HOST: '127.0.0.1',
        RATE_LIMIT_MAX: '0',
        MAX_ROOMS_PER_IP: '0',
      },
      stdio: 'pipe',
    });
    await waitForHttp(`http://127.0.0.1:${PORT_GITCG}/healthz`);

    lobbyProc = spawn(process.execPath, [path.join(PLAYGROUND_ROOT, 'lobby/server.mjs')], {
      cwd: PLAYGROUND_ROOT,
      env: {
        ...process.env,
        PORT: String(PORT_LOBBY),
        HOST: '127.0.0.1',
        POLL_MS: '5000',
        LOBBY_CONFIG: tmpLobbyCfg,
      },
      stdio: 'pipe',
    });
    await waitForHttp(`http://127.0.0.1:${PORT_LOBBY}/lobby-api/healthz`);

    proxyServer = startReverseProxy();
    await new Promise<void>((resolve) => proxyServer!.listen(PORT_PROXY, '127.0.0.1', () => resolve()));

    const ctx1 = await browser.newContext();
    const ctx2 = await browser.newContext();
    await attachOfflineGuard(ctx1, externalRequests);
    await attachOfflineGuard(ctx2, externalRequests);
    const p1 = await ctx1.newPage();
    const p2 = await ctx2.newPage();

    // 1. 从 Polaris 游戏大厅进入（确认七圣召唤在线且截图 01）
    await p1.goto(`${PROXY_ORIGIN}/`, { waitUntil: 'networkidle' });
    const gitcgCard = p1.locator('.card', { hasText: '七圣召唤' }).first();
    await expect(gitcgCard).toBeVisible();
    await expect(gitcgCard).toContainText('在线');
    await p1.screenshot({ path: path.join(SCREENSHOTS_DIR, '01_polaris_lobby.png'), fullPage: true });

    // 2. 点击进入七圣召唤首页（等待目录加载完显示角色名称后截图 02）
    await gitcgCard.click();
    await p1.waitForURL(/\/gitcg\/$/);
    await expect(p1.getByRole('heading', { name: /七圣召唤/ })).toBeVisible();
    await expect(p1.getByText('迪卢克', { exact: true }).first()).toBeVisible();
    await p1.screenshot({ path: path.join(SCREENSHOTS_DIR, '02_gitcg_home.png'), fullPage: false });

    // 3. 卡牌图鉴：中英文搜索 + 筛选 + 详情弹窗（技能、召唤物、关键词）+ 截图 03
    await p1.getByRole('button', { name: '卡牌图鉴' }).click();
    await expect(p1.getByRole('button', { name: /标准角色牌 \(147\)/ })).toBeVisible();
    await p1.getByLabel('搜索卡牌图鉴').fill('Ganyu');
    await expect(p1.getByRole('button', { name: /甘雨/ })).toBeVisible();
    await p1.getByLabel('搜索卡牌图鉴').fill('');
    await p1.getByRole('button', { name: /甘雨/ }).first().click();
    await expect(p1.getByRole('dialog')).toContainText('流天射术');
    await expect(p1.getByRole('dialog')).toContainText('关键词说明');
    await p1.screenshot({ path: path.join(SCREENSHOTS_DIR, '03_card_encyclopedia.png'), fullPage: false });
    await p1.getByRole('button', { name: '关闭' }).click();

    // 4. 可视化牌组构筑器：新建 + 手动选3角色 + 官方分享码导入导出 + 服务端校验保存 + 截图 04
    await p1.getByRole('button', { name: '牌组构筑' }).click();
    await p1.getByRole('button', { name: '+ 新建' }).click();
    // 选入 迪卢克 / 凯亚 / 芭芭拉 并导入官方分享码补齐 30 张行动牌后改名保存
    await p1.getByRole('button', { name: '+ 加入队伍' }).nth(0).click();
    await p1.getByRole('button', { name: '+ 加入队伍' }).nth(1).click();
    await p1.getByRole('button', { name: '+ 加入队伍' }).nth(2).click();
    // 借用内置预设导出一个真实官方分享码再重新导入，验证完整编解码链路
    await p1.getByLabel('加载内置预设模板').selectOption('melt-starter');
    await p1.getByRole('button', { name: '生成当前牌组分享码' }).click();
    const shareCodeInput = p1.getByLabel('导出的官方分享码');
    await expect(shareCodeInput).not.toHaveValue('');
    const exportedCode = await shareCodeInput.inputValue();
    await p1.getByPlaceholder('粘贴 68 位七圣召唤分享码…').fill(exportedCode);
    await p1.getByRole('button', { name: '导入' }).click();
    await p1.locator('input[maxlength="32"]').fill('Alpha双融自定义');
    await p1.getByRole('button', { name: '保存并服务端校验' }).click();
    await expect(p1.getByText(/已保存并校验通过/)).toBeVisible();
    await p1.screenshot({ path: path.join(SCREENSHOTS_DIR, '04_deck_builder.png'), fullPage: false });
    await p1.getByRole('button', { name: '保存并用于对战' }).click();

    // 5. 创建房间并由玩家二从大厅加入 & 准备（截图 05）
    await p1.getByPlaceholder('输入昵称（1–12 字）').fill('旅者甲');
    await p1.getByRole('button', { name: '创建七圣召唤房间' }).click();
    await p1.waitForURL(/\/gitcg\/room\/[A-HJ-NP-Z2-9]{6}/);
    const roomUrl = p1.url();
    const roomCode = roomUrl.split('/room/')[1]!;

    await p2.goto(`${PROXY_ORIGIN}/gitcg/?room=${roomCode}`, { waitUntil: 'networkidle' });
    await p2.getByPlaceholder('输入昵称（1–12 字）').fill('旅者乙');
    await p2.getByRole('button', { name: '加入房间' }).click();
    await p2.getByRole('button', { name: '准备就绪' }).click();
    await expect(p1.getByText('已准备')).toBeVisible();
    await p1.screenshot({ path: path.join(SCREENSHOTS_DIR, '05_room_waiting.png'), fullPage: false });
    await p1.getByRole('button', { name: '开始对局' }).click();

    // 6. 正式对局：起始换牌 -> 选首发 -> 重投（截图 06）
    await completeOpeningPhases(p1, p2);
    await expect(p1.getByTestId('turn-indicator')).toContainText('轮到你决策');
    await expect(p1.getByRole('button', { name: /宣布回合结束/ })).toBeVisible();
    // 验证不可用技能（如大招或元素战技）已禁用并给出明确原因说明（充能不足或元素骰不足）
    await expect(p1.getByRole('button', { name: /充能不足|元素骰不足/ }).first()).toBeDisabled();
    await p1.screenshot({ path: path.join(SCREENSHOTS_DIR, '06_battle_table.png'), fullPage: true });

    // 7. 尝试推进若干次出牌/调和/技能以触发元素反应并验证真实刷新断线重连（截图 07）
    // 先测试玩家二刷新页面自动断线重连恢复
    await p2.reload({ waitUntil: 'networkidle' });
    await expect(p2.getByText(`房间 ${roomCode}`)).toBeVisible();
    await expect(p2.getByText(/第 \d+ 回合/)).toBeVisible();
    // 确认玩家二视角下对手手牌绝不暴露名称，仅渲染卡背
    await expect(p2.locator('img[alt="对手隐藏手牌"]').first()).toBeVisible();

    let capturedReaction = false;
    let switchedTurn = false;
    for (let step = 0; step < 72 && !capturedReaction; step += 1) {
      if (await p1.getByRole('button', { name: /确认重投/ }).isVisible()) {
        await p1.getByRole('button', { name: /确认重投/ }).click({ force: true }).catch(() => {});
        await p1.waitForTimeout(150);
      }
      if (await p2.getByRole('button', { name: /确认重投/ }).isVisible()) {
        await p2.getByRole('button', { name: /确认重投/ }).click({ force: true }).catch(() => {});
        await p2.waitForTimeout(150);
      }

      const p1Turn = (await p1.getByTestId('turn-indicator').textContent())?.includes('轮到你决策');
      const actor = p1Turn ? p1 : p2;

      if (await actor.getByRole('button', { name: /确认重投/ }).isVisible()) {
        continue;
      }

      const rxSkill = actor.locator('button[title="点击发动技能"]:not([disabled])', {
        hasText: /蒸发|融化|超载|感电|超导|冻结|扩散|结晶|燃烧|绽放|原激化/,
      });
      if ((await rxSkill.count()) > 0) {
        await rxSkill.first().click();
        await p1.waitForTimeout(320);
        if ((await p1.locator('.animate-reaction-banner', { hasText: '元素反应' }).count()) > 0) {
          await p1.evaluate(() => window.scrollTo(0, 0));
          await p1.screenshot({ path: path.join(SCREENSHOTS_DIR, '07_elemental_reaction.png'), fullPage: true });
          capturedReaction = true;
          break;
        }
        switchedTurn = false;
        continue;
      }

      // 优先发动元素战技（idx >= 1）挂上元素附着，或水系法师普攻（芭芭拉 idx 0 也附着水元素）
      const usableSkill = actor.locator('button[title="点击发动技能"]:not([disabled])');
      const count = await usableSkill.count();
      if (count > 1) {
        await usableSkill.nth(1).click();
        await p1.waitForTimeout(320);
        if ((await p1.locator('.animate-reaction-banner', { hasText: '元素反应' }).count()) > 0) {
          await p1.evaluate(() => window.scrollTo(0, 0));
          await p1.screenshot({ path: path.join(SCREENSHOTS_DIR, '07_elemental_reaction.png'), fullPage: true });
          capturedReaction = true;
          break;
        }
        switchedTurn = false;
        continue;
      }

      // 尝试切换到另一位不同元素角色以配合已有附着打元素反应（例如凯亚/芭芭拉）
      const switchable = actor.locator('[data-testid^="char-card-"]', { hasText: '点击切换角色' });
      if (!switchedTurn && (await switchable.count()) > 0) {
        const idx = step % (await switchable.count());
        await switchable.nth(idx).click();
        switchedTurn = true;
        await actor.waitForTimeout(200);
        continue;
      }

      // 若元素骰不匹配当前角色，尝试调和一张手牌
      const tuneBtn = actor.getByRole('button', { name: '调和' }).first();
      if (await tuneBtn.isVisible()) {
        await tuneBtn.click();
        await actor.waitForTimeout(180);
        continue;
      }

      if (count === 1) {
        await usableSkill.first().click();
        await p1.waitForTimeout(320);
        if ((await p1.locator('.animate-reaction-banner', { hasText: '元素反应' }).count()) > 0) {
          await p1.evaluate(() => window.scrollTo(0, 0));
          await p1.screenshot({ path: path.join(SCREENSHOTS_DIR, '07_elemental_reaction.png'), fullPage: true });
          capturedReaction = true;
          break;
        }
        switchedTurn = false;
        continue;
      }

      const endBtn = actor.getByRole('button', { name: '宣布回合结束' });
      if (await endBtn.isEnabled()) {
        await endBtn.click();
        switchedTurn = false;
        await actor.waitForTimeout(220);
        continue;
      }
      await actor.waitForTimeout(200);
    }

    expect(capturedReaction).toBe(true);

    // 8. 完成胜负结算（玩家二认输结束 -> 验证双方结算弹窗并截图 08），随后返回 Polaris 大厅
    await p2.getByRole('button', { name: '认输' }).click();
    await expect(p1.getByTestId('match-result-modal')).toContainText('胜利');
    await expect(p2.getByTestId('match-result-modal')).toContainText('对局结束');
    await p1.screenshot({ path: path.join(SCREENSHOTS_DIR, '08_match_result.png'), fullPage: true });

    await p1.getByRole('link', { name: '返回 Polaris 游乐场' }).click();
    await p1.waitForURL(`${PROXY_ORIGIN}/`);
    expect(externalRequests).toEqual([]);

    await ctx1.close();
    await ctx2.close();
  } finally {
    proxyServer?.close();
    await Promise.all([stopChild(gitcgProc), stopChild(lobbyProc)]);
    await fs.rm(tmpLobbyCfg, { force: true });
  }
});
