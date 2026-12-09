import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GITCG_ROOT = path.resolve(HERE, '..');
const SCREENSHOTS_DIR = path.join(GITCG_ROOT, 'docs/screenshots');
const RECORDINGS_DIR = path.join(GITCG_ROOT, 'docs/recordings');

const BASE_PORT = 14450;

function createGitcgPrefixProxy(targetPort: number): http.Server {
  const server = http.createServer((req, res) => {
    const rawUrl = req.url ?? '/';
    const stripped = rawUrl.startsWith('/gitcg') ? rawUrl.slice('/gitcg'.length) || '/' : rawUrl;
    const proxyReq = http.request(
      { hostname: '127.0.0.1', port: targetPort, path: stripped, method: req.method, headers: { ...req.headers, host: `127.0.0.1:${targetPort}` } },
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
  });
  server.on('upgrade', (req, clientSocket, head) => {
    const rawUrl = req.url ?? '/';
    const stripped = rawUrl.startsWith('/gitcg') ? rawUrl.slice('/gitcg'.length) || '/' : rawUrl;
    const up = net.connect(targetPort, '127.0.0.1', () => {
      let headerText = `${req.method} ${stripped} HTTP/${req.httpVersion}\r\n`;
      for (const [k, v] of Object.entries(req.headers)) {
        if (v !== undefined) headerText += `${k}: ${Array.isArray(v) ? v.join(', ') : v}\r\n`;
      }
      up.write(`${headerText}\r\n`);
      if (head.length) up.write(head);
      up.pipe(clientSocket);
      clientSocket.pipe(up);
    });
    up.on('error', () => clientSocket.destroy());
    clientSocket.on('error', () => up.destroy());
  });
  return server;
}

async function waitForHttp(url: string, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 120));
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

async function attachOfflineGuard(ctx: BrowserContext, externalUrls: string[]): Promise<void> {
  await ctx.route('**/*', async (route) => {
    const url = route.request().url();
    if (/^(http:\/\/127\.0\.0\.1|http:\/\/localhost|data:|blob:|about:)/.test(url)) {
      await route.continue();
      return;
    }
    externalUrls.push(url);
    await route.abort();
  });
}

async function completeOpeningPhases(p1: Page, p2: Page) {
  await expect(p1.getByRole('button', { name: /确认换牌/ })).toBeVisible();
  await expect(p2.getByRole('button', { name: /确认换牌/ })).toBeVisible();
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

async function assertNoHorizontalOverflow(page: Page, contextLabel: string) {
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(dims.scrollWidth, `${contextLabel} overflow (${dims.scrollWidth} > ${dims.innerWidth})`).toBeLessThanOrEqual(
    dims.innerWidth + 1,
  );
}

test.describe('Phase 5 Beta 多端多浏览器与完整击杀对局矩阵', () => {
  test('完整双人对局直至自然全员击倒胜利（无认输）并录制实战视频', async ({ browser }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium-desktop', '自然全击倒与视频录制仅在主桌面浏览器执行一次');
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
    await fs.mkdir(RECORDINGS_DIR, { recursive: true });

    const port = BASE_PORT + 1;
    const proxyPort = BASE_PORT + 11;
    const origin = `http://127.0.0.1:${proxyPort}/gitcg/`;
    const external: string[] = [];
    const gitcgProc = spawn(process.execPath, [path.join(GITCG_ROOT, 'packages/server/dist/index.js')], {
      cwd: GITCG_ROOT,
      env: {
        ...process.env,
        PORT: String(port),
        HOST: '127.0.0.1',
        RATE_LIMIT_MAX: '0',
        MAX_ROOMS_PER_IP: '0',
        NODE_ENV: 'test',
        GITCG_ALLOW_TEST_FLAGS: '1',
        GITCG_TEST_ALWAYS_OMNI: '1',
      },
      stdio: 'pipe',
    });
    const proxy = createGitcgPrefixProxy(port);

    const tmpVideoDir = path.join(HERE, '.tmp-video');
    await fs.mkdir(tmpVideoDir, { recursive: true });

    const ctx1 = await browser.newContext({
      viewport: { width: 1366, height: 860 },
      recordVideo: { dir: tmpVideoDir, size: { width: 960, height: 604 } },
    });
    const ctx2 = await browser.newContext({ viewport: { width: 1366, height: 860 } });

    try {
      await waitForHttp(`http://127.0.0.1:${port}/healthz`);
      await new Promise<void>((r) => proxy.listen(proxyPort, '127.0.0.1', () => r()));
      await attachOfflineGuard(ctx1, external);
      await attachOfflineGuard(ctx2, external);

      const p1 = await ctx1.newPage();
      const p2 = await ctx2.newPage();

      await p1.goto(origin, { waitUntil: 'networkidle' });
      await p1.getByPlaceholder('输入昵称（1–12 字）').fill('击杀先锋');
      await p1.getByRole('button', { name: '创建七圣召唤房间' }).click();
      await p1.waitForURL(/\/gitcg\/room\/[A-HJ-NP-Z2-9]{6}/);
      const code = p1.url().split('/room/')[1]!;

      await p2.goto(`${origin}?room=${code}`, { waitUntil: 'networkidle' });
      await p2.getByPlaceholder('输入昵称（1–12 字）').fill('沙包勇者');
      await p2.getByRole('button', { name: '加入房间' }).click();
      await p2.getByRole('button', { name: '准备就绪' }).click();
      await p1.getByRole('button', { name: '开始对局' }).click();

      await completeOpeningPhases(p1, p2);

      // 校验牌堆锚点、局内手牌 7:12 无裁剪比例、右键手牌居中放大与出牌元素特效
      await expect(p1.getByTestId('my-deck-pile')).toBeVisible();
      await expect(p1.getByTestId('opp-deck-pile')).toBeVisible();

      const firstHandCard = p1.locator('[data-testid^="hand-card-"]').first();
      await expect(firstHandCard).toBeVisible();
      const handBox = await firstHandCard.locator('[data-card-aspect="7/12"]').first().boundingBox();
      expect(handBox).not.toBeNull();
      const handRatio = handBox!.height / handBox!.width;
      expect(handRatio).toBeGreaterThanOrEqual(1.55);
      expect(handRatio).toBeLessThanOrEqual(1.85);

      await firstHandCard.click({ button: 'right' });
      const zoomModal = p1.getByTestId('hand-card-zoom-modal');
      await expect(zoomModal).toBeVisible();
      await expect(zoomModal).toContainText('手牌详细效果');
      await expect(zoomModal).toContainText('费用数据');
      await p1.waitForTimeout(260);
      await p1.screenshot({ path: path.join(SCREENSHOTS_DIR, '11_hand_card_zoom.png'), fullPage: false });
      await p1.keyboard.press('Escape');
      await expect(zoomModal).toBeHidden();

      // 打出一张可用手牌，验证元素特效与卡牌中央展示
      const playableBtn = p1.locator('[data-testid^="hand-card-"] button:has-text("打出"):not([disabled])').first();
      if ((await playableBtn.count()) > 0) {
        await playableBtn.click();
        const targetChar = p1.locator('[data-testid^="char-card-p0-"]', { hasText: '点击选择目标' });
        if ((await targetChar.count()) > 0) {
          await targetChar.first().click();
        }
        const playedVfx = p1.getByTestId('played-card-vfx');
        await expect(playedVfx).toBeVisible({ timeout: 3000 });
        await expect(playedVfx).toHaveAttribute('data-element', /^(cryo|hydro|pyro|electro|anemo|geo|dendro|omni)$/);
        await p1.screenshot({ path: path.join(SCREENSHOTS_DIR, '12_played_card_element_vfx.png'), fullPage: false });
      }

      // P1 不断使用高伤技能（元素战技/元素爆发/普攻）及切角，P2 直接跳过或切上存活角色直到 P2 全部 3 人被击倒
      let lethalEnded = false;
      for (let step = 0; step < 120; step += 1) {
        if ((await p1.getByTestId('match-result-modal').count()) > 0) {
          lethalEnded = true;
          break;
        }

        // 处理重投阶段与阵亡后强制选人（必须先于 turn-indicator，因为 chooseActive 时无“宣布回合结束”按钮）
        let handledPrompt = false;
        for (const [side, page] of [[0, p1], [1, p2]] as const) {
          const rr = page.getByRole('button', { name: /确认重投/ });
          if ((await rr.count()) > 0 && (await rr.isVisible())) {
            await rr.click({ timeout: 3000 }).catch(() => {});
            handledPrompt = true;
          }
          const choose = page.locator(`[data-testid^="char-card-p${side}-"]`, { hasText: '点击设为出战' });
          if ((await choose.count()) > 0) {
            await choose.first().click({ timeout: 3000 }).catch(() => {});
            handledPrompt = true;
          }
        }
        if (handledPrompt) {
          await p1.waitForTimeout(160);
          continue;
        }

        const p1Turn = (await p1.getByTestId('turn-indicator').textContent())?.includes('轮到你决策');
        if (p1Turn) {
          const skills = p1.locator('button[title="点击发动技能"]:not([disabled])');
          const sc = await skills.count();
          if (sc > 0) {
            // 优先后位爆发/战技（伤害最高）
            await skills.nth(sc - 1).click({ timeout: 3000 }).catch(() => {});
          } else {
            const endBtn = p1.getByRole('button', { name: '宣布回合结束' });
            if ((await endBtn.count()) > 0 && (await endBtn.isEnabled())) {
              await endBtn.click({ timeout: 3000 }).catch(() => {});
            }
          }
        } else {
          const p2Turn = (await p2.getByTestId('turn-indicator').textContent())?.includes('轮到你决策');
          if (p2Turn) {
            const endBtn = p2.getByRole('button', { name: '宣布回合结束' });
            if ((await endBtn.count()) > 0 && (await endBtn.isEnabled())) {
              await endBtn.click({ timeout: 3000 }).catch(() => {});
            }
          }
        }
        await p1.waitForTimeout(150);
      }

      if (!lethalEnded) {
        await expect(p1.getByTestId('match-result-modal')).toBeVisible({ timeout: 5000 });
      }
      await expect(p1.getByTestId('match-result-modal')).toContainText('胜利');
      await expect(p2.getByTestId('match-result-modal')).toContainText('对局结束');
      await p1.screenshot({ path: path.join(SCREENSHOTS_DIR, '10_natural_lethal_ko.png'), fullPage: true });

      const videoPath = await p1.video()?.path();
      await ctx1.close();
      await ctx2.close();

      if (videoPath) {
        const dest = path.join(RECORDINGS_DIR, 'beta-match.webm');
        await fs.copyFile(videoPath, dest);
      }
      expect(external).toEqual([]);
    } finally {
      proxy.close();
      await ctx1.close().catch(() => {});
      await ctx2.close().catch(() => {});
      await stopChild(gitcgProc);
      await fs.rm(tmpVideoDir, { recursive: true, force: true });
    }
  });

  test('跨浏览器/移动端无溢出适配、/api/legal 弹窗、关闭页重连与认输闭环', async ({ browser }, testInfo) => {
    const port = BASE_PORT + 2;
    const proxyPort = BASE_PORT + 12;
    const origin = `http://127.0.0.1:${proxyPort}/gitcg/`;
    const external: string[] = [];

    const gitcgProc = spawn(process.execPath, [path.join(GITCG_ROOT, 'packages/server/dist/index.js')], {
      cwd: GITCG_ROOT,
      env: {
        ...process.env,
        PORT: String(port),
        HOST: '127.0.0.1',
        RATE_LIMIT_MAX: '0',
        MAX_ROOMS_PER_IP: '0',
      },
      stdio: 'pipe',
    });
    const proxy = createGitcgPrefixProxy(port);

    const ctx1 = await browser.newContext();
    const ctx2 = await browser.newContext();

    try {
      await waitForHttp(`http://127.0.0.1:${port}/healthz`);
      await new Promise<void>((r) => proxy.listen(proxyPort, '127.0.0.1', () => r()));
      await attachOfflineGuard(ctx1, external);
      await attachOfflineGuard(ctx2, external);

      const p1 = await ctx1.newPage();
      const p2 = await ctx2.newPage();

      await p1.goto(origin, { waitUntil: 'networkidle' });
      await expect(p1.getByText('v7.1.0 Beta')).toBeVisible();
      await assertNoHorizontalOverflow(p1, `${testInfo.project.name} home`);

      // 验证开源许可证与素材声明弹窗 (/api/legal)
      await p1.getByRole('button', { name: /开源许可证与美术版权声明/ }).click();
      await expect(p1.getByText('AGPL-3.0-or-later')).toBeVisible();
      await expect(p1.getByText(/@gi-tcg\/core/).first()).toBeVisible();
      await p1.getByRole('button', { name: '关闭' }).click();

      // 检查牌组构筑器新特性（仅看当前阵容可用 + 曲线 + 7:12 无裁剪卡面）及零溢出
      await p1.getByRole('button', { name: '牌组构筑' }).click();
      await expect(p1.getByText('行动牌骰费曲线')).toBeVisible();
      const builderBox = await p1.locator('[data-card-aspect="7/12"]').first().boundingBox();
      expect(builderBox).not.toBeNull();
      expect(builderBox!.height / builderBox!.width).toBeGreaterThanOrEqual(1.55);
      expect(builderBox!.height / builderBox!.width).toBeLessThanOrEqual(1.85);
      await assertNoHorizontalOverflow(p1, `${testInfo.project.name} builder`);
      await p1.getByRole('button', { name: '对战大厅' }).click();

      // 建房并加入
      await p1.getByPlaceholder('输入昵称（1–12 字）').fill('跨端甲');
      await p1.getByRole('button', { name: '创建七圣召唤房间' }).click();
      await p1.waitForURL(/\/gitcg\/room\/[A-HJ-NP-Z2-9]{6}/);
      const code = p1.url().split('/room/')[1]!;

      await p2.goto(`${origin}?room=${code}`, { waitUntil: 'networkidle' });
      await p2.getByPlaceholder('输入昵称（1–12 字）').fill('跨端乙');
      await p2.getByRole('button', { name: '加入房间' }).click();
      await p2.getByRole('button', { name: '准备就绪' }).click();
      await p1.getByRole('button', { name: '开始对局' }).click();

      await completeOpeningPhases(p1, p2);
      await expect(p1.getByTestId('turn-indicator')).toContainText('轮到你决策');
      await assertNoHorizontalOverflow(p1, `${testInfo.project.name} battle`);

      if (testInfo.project.name === 'chromium-mobile') {
        await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
        await p1.screenshot({ path: path.join(SCREENSHOTS_DIR, '09_mobile_battle.png'), fullPage: true });
      }

      // 真实关闭页并重新打开重连验证（同 Origin localStorage 会话保持）
      await p2.close();
      const p2Reopen = await ctx2.newPage();
      await p2Reopen.goto(origin, { waitUntil: 'networkidle' });
      await expect(p2Reopen.getByText(`房间 ${code}`)).toBeVisible();
      await expect(p2Reopen.getByText(/第 \d+ 回合/)).toBeVisible();

      // 认输结束对局验证闭环
      await p2Reopen.getByRole('button', { name: '认输' }).click();
      await expect(p1.getByTestId('match-result-modal')).toContainText('胜利');
      expect(external).toEqual([]);
    } finally {
      proxy.close();
      await ctx1.close().catch(() => {});
      await ctx2.close().catch(() => {});
      await stopChild(gitcgProc);
    }
  });
});
