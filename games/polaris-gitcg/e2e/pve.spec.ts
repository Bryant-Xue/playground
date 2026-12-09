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
const BASE_PORT = 14460;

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

/** 启动本地离线 Mock DeepSeek OpenAI 兼容端点，零外部网络费用验证完整 PvE 流程 */
function createMockDeepSeekHttp(): { server: http.Server; listen: () => Promise<number>; getCalls: () => number } {
  let calls = 0;
  const server = http.createServer(async (req, res) => {
    calls += 1;
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as {
      messages?: Array<{ role: string; content: string }>;
    };
    const userContent = body.messages?.find((m) => m.role === 'user')?.content ?? '{}';
    let actionId = 0;
    let reason = '保持稳健节奏观察局势';
    try {
      const ctx = JSON.parse(userContent) as {
        candidates?: Array<{ actionId: number; kind: string }>;
      };
      const endCand = ctx.candidates?.find((c) => c.kind === 'declareEnd');
      const fallbackCand = ctx.candidates?.[ctx.candidates.length - 1] ?? ctx.candidates?.[0];
      if (endCand) {
        actionId = endCand.actionId;
        reason = '保存骰子并争取下回合先手';
      } else if (fallbackCand) {
        actionId = fallbackCand.actionId;
      }
    } catch {
      /* fallback 0 */
    }
    await new Promise((r) => setTimeout(r, 35));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ actionId, reason }) } }],
        usage: { prompt_tokens: 420, prompt_cache_hit_tokens: 180, completion_tokens: 18 },
      }),
    );
  });
  return {
    server,
    getCalls: () => calls,
    listen: () =>
      new Promise<number>((resolve) => {
        server.listen(0, '127.0.0.1', () => {
          const addr = server.address();
          resolve(typeof addr === 'object' && addr ? addr.port : 0);
        });
      }),
  };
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

async function assertNoHorizontalOverflow(page: Page, label: string) {
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(dims.scrollWidth, `${label} overflow (${dims.scrollWidth} > ${dims.innerWidth})`).toBeLessThanOrEqual(
    dims.innerWidth + 1,
  );
}

test.describe('PvE 冒险闯关与自由练习模式（Mock DeepSeek 离线 E2E）', () => {
  test('3章12关闯关、击败AI结算三星、解锁下一关持久化、重开与自由练习', async ({ browser }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium-desktop', '完整 PvE 通关在主桌面浏览器执行一次');
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });

    const mockDeepSeek = createMockDeepSeekHttp();
    const deepseekPort = await mockDeepSeek.listen();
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
        GITCG_AI_ENABLED: 'true',
        DEEPSEEK_API_KEY: 'sk-e2e-mock-secret',
        DEEPSEEK_BASE_URL: `http://127.0.0.1:${deepseekPort}`,
      },
      stdio: 'pipe',
    });
    const proxy = createGitcgPrefixProxy(port);
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 } });

    try {
      await waitForHttp(`http://127.0.0.1:${port}/healthz`);
      await new Promise<void>((r) => proxy.listen(proxyPort, '127.0.0.1', () => r()));
      await attachOfflineGuard(ctx, external);

      const page = await ctx.newPage();
      await page.goto(origin, { waitUntil: 'networkidle' });

      // 1. 进入冒险闯关页面，校验 3 章 12 关、ch1-1 已解锁、ch1-2 未解锁并截图
      await page.getByRole('button', { name: '冒险闯关', exact: true }).click();
      await expect(page.getByText('第一章：元素试炼')).toBeVisible();
      await expect(page.getByText('第二章：战术试炼')).toBeVisible();
      await expect(page.getByText('第三章：冠军之路')).toBeVisible();
      await expect(page.getByText('DeepSeek + 本地混合 AI 已就绪')).toBeVisible();
      await expect(page.getByTestId('pve-stage-ch1-2').getByRole('button', { name: '未解锁' })).toBeDisabled();
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, '13_pve_campaign.png'), fullPage: false });

      // 2. 启动 1-1 关挑战（玩家仅需单端操作，AI 异步接管）
      await page.getByTestId('pve-stage-ch1-1').getByRole('button', { name: '开始挑战' }).click();
      await expect(page.getByText('1-1 炽冰融解入门')).toBeVisible();
      await expect(page.getByRole('button', { name: /确认换牌/ })).toBeVisible();
      await page.getByRole('button', { name: /确认换牌/ }).click();

      await page.locator('[data-testid^="char-card-p0-"]', { hasText: '点击设为出战' }).first().click();
      await expect(page.getByRole('button', { name: /确认重投/ })).toBeVisible({ timeout: 8000 });
      await page.getByRole('button', { name: /确认重投/ }).click();

      await expect(page.getByTestId('turn-indicator')).toContainText('轮到你决策', { timeout: 8000 });
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, '15_pve_battle.png'), fullPage: true });

      // 3. 持续使用强力技能完成对局并检验三星评价与解锁 ch1-2
      for (let step = 0; step < 90; step += 1) {
        if ((await page.getByTestId('match-result-modal').count()) > 0) break;

        const reroll = page.getByRole('button', { name: /确认重投/ });
        if ((await reroll.count()) > 0 && (await reroll.isVisible())) {
          await reroll.click({ timeout: 3000 }).catch(() => {});
          await page.waitForTimeout(160);
          continue;
        }
        const choose = page.locator('[data-testid^="char-card-p0-"]', { hasText: '点击设为出战' });
        if ((await choose.count()) > 0) {
          await choose.first().click({ timeout: 3000 }).catch(() => {});
          await page.waitForTimeout(160);
          continue;
        }

        const isMyTurn = (await page.getByTestId('turn-indicator').textContent())?.includes('轮到你决策');
        if (isMyTurn) {
          const skills = page.locator('button[title="点击发动技能"]:not([disabled])');
          const sc = await skills.count();
          if (sc > 0) {
            await skills.nth(sc - 1).click({ timeout: 3000 }).catch(() => {});
          } else {
            const endBtn = page.getByRole('button', { name: '宣布回合结束' });
            if ((await endBtn.count()) > 0 && (await endBtn.isEnabled())) {
              await endBtn.click({ timeout: 3000 }).catch(() => {});
            }
          }
        }
        await page.waitForTimeout(160);
      }

      const resultModal = page.getByTestId('match-result-modal');
      await expect(resultModal).toBeVisible({ timeout: 8000 });
      await expect(resultModal).toContainText('胜利');
      await expect(page.getByTestId('pve-earned-stars')).toContainText('★');
      await expect(resultModal).toContainText('AI 决策统计');
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, '16_pve_result_stars.png'), fullPage: false });

      // 验证重新挑战按钮可立即重置对局
      await resultModal.getByRole('button', { name: '重新挑战' }).click();
      await expect(page.getByRole('button', { name: /确认换牌/ })).toBeVisible({ timeout: 5000 });
      await page.getByRole('button', { name: '退出房间' }).click();

      // 4. 刷新页面确认 ch1-2 解锁已通过 localStorage 持久化
      await page.reload({ waitUntil: 'networkidle' });
      await page.getByRole('button', { name: '冒险闯关', exact: true }).click();
      await expect(page.getByTestId('pve-stage-ch1-2').getByRole('button', { name: '开始挑战' })).toBeEnabled();

      // 5. 测试自由练习模式及战术简报展示
      await page.getByRole('button', { name: '自由练习', exact: true }).click();
      await expect(page.getByRole('heading', { name: /自由练习/ })).toBeVisible();
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, '14_pve_practice.png'), fullPage: false });

      await page.getByRole('button', { name: '开始自由练习对局' }).click();
      await page.getByRole('button', { name: /确认换牌/ }).click();
      await page.locator('[data-testid^="char-card-p0-"]', { hasText: '点击设为出战' }).first().click();
      await page.getByRole('button', { name: /确认重投/ }).click({ timeout: 8000 });
      await expect(page.getByTestId('turn-indicator')).toContainText('轮到你决策', { timeout: 8000 });
      // 自由练习中展示 AI 公开战术注释
      await expect(page.getByTestId('pve-tactical-note')).toBeVisible({ timeout: 5000 });

      expect(mockDeepSeek.getCalls()).toBeGreaterThan(0);
      expect(external).toEqual([]);
    } finally {
      proxy.close();
      mockDeepSeek.server.close();
      await ctx.close().catch(() => {});
      await stopChild(gitcgProc);
    }
  });

  test('移动端 390px 闯关与自由练习视图零水平溢出', async ({ browser }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium-mobile', '移动端溢出检验仅在 mobile 项目运行');
    const port = BASE_PORT + 2;
    const proxyPort = BASE_PORT + 12;
    const origin = `http://127.0.0.1:${proxyPort}/gitcg/`;
    const external: string[] = [];

    const gitcgProc = spawn(process.execPath, [path.join(GITCG_ROOT, 'packages/server/dist/index.js')], {
      cwd: GITCG_ROOT,
      env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', RATE_LIMIT_MAX: '0', MAX_ROOMS_PER_IP: '0' },
      stdio: 'pipe',
    });
    const proxy = createGitcgPrefixProxy(port);
    const ctx = await browser.newContext();
    try {
      await waitForHttp(`http://127.0.0.1:${port}/healthz`);
      await new Promise<void>((r) => proxy.listen(proxyPort, '127.0.0.1', () => r()));
      await attachOfflineGuard(ctx, external);
      const page = await ctx.newPage();
      await page.goto(origin, { waitUntil: 'networkidle' });
      await page.getByRole('button', { name: '冒险闯关', exact: true }).click();
      await expect(page.getByText('第一章：元素试炼')).toBeVisible();
      await assertNoHorizontalOverflow(page, 'mobile campaign');

      await page.getByRole('button', { name: '自由练习', exact: true }).click();
      await expect(page.getByRole('heading', { name: /自由练习/ })).toBeVisible();
      await assertNoHorizontalOverflow(page, 'mobile practice');
      expect(external).toEqual([]);
    } finally {
      proxy.close();
      await ctx.close().catch(() => {});
      await stopChild(gitcgProc);
    }
  });
});
