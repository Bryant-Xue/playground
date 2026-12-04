// 模拟：玩家浏览器里装着旧版（根路径）吹牛扑克的 SW，然后站点切换到大厅 + /bluff/
import { chromium } from 'playwright';
import { spawn, execSync } from 'node:child_process';
const [,, scr, bluffDir] = process.argv;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = (cfg) => spawn('caddy', ['run', '--config', cfg, '--adapter', 'caddyfile'], { stdio: 'ignore' });
const old = spawn('node', [`${bluffDir}/packages/server/dist/index.js`], { env: { ...process.env, PORT: '4301', HOST: '127.0.0.1', NODE_ENV: 'production', SERVE_CLIENT_DIR: `${scr}/olddist` }, stdio: 'ignore' });
try { execSync('pkill -f "Caddyfile.local"'); } catch {}
await sleep(1500);
let caddy = run(`${scr}/Caddyfile.old`);
await sleep(1500);
const ctx = await chromium.launchPersistentContext(`${scr}/profile-${Date.now()}`, { channel: 'chromium', headless: true });
const page = ctx.pages()[0] ?? await ctx.newPage();
const log = (...a) => console.log('·', ...a);
await page.goto('http://127.0.0.1:8080/');
await page.getByTestId('nickname-input').waitFor();
await page.evaluate(async () => { await navigator.serviceWorker.ready; });
log('旧版：SW 已安装，控制者 =', await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL));
log('旧版缓存：', await page.evaluate(() => caches.keys()));

// —— 切换到新配置 ——
caddy.kill(); await sleep(800);
caddy = run(`${scr}/Caddyfile.local`); await sleep(1500);

// 场景 1：打开根路径。第一次仍由旧 SW 给出旧页面，随后新 SW 接管、页面自动刷新成大厅
await page.goto('http://127.0.0.1:8080/');
const t0 = Date.now();
await page.locator('h1:has-text("玩点什么")').waitFor({ timeout: 20000 });
log(`根路径：${Date.now() - t0}ms 后显示大厅；控制者 =`, await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL));
log('切换后缓存：', await page.evaluate(() => caches.keys()));

// 场景 2：旧邀请链接
const host = await (await chromium.launch({ channel: 'chromium' })).newPage();
await host.goto('http://127.0.0.1:8080/bluff/');
await host.getByTestId('nickname-input').fill('房主');
await host.getByTestId('create-room').click();
const code = (await host.getByTestId('room-code').textContent()).trim();
await page.goto(`http://127.0.0.1:8080/room/${code}`);
await page.waitForURL(`**/bluff/room/${code}`, { timeout: 15000 });
await page.getByTestId('room-code-input').waitFor();
log('旧链接 →', new URL(page.url()).pathname, '输入框 =', await page.getByTestId('room-code-input').inputValue());
await page.getByTestId('nickname-input').fill('老玩家');
await page.getByTestId('join-room').click();
await page.getByTestId('room-code').waitFor();
log('老玩家已加入房间', await page.getByTestId('room-code').textContent());
log('注册的 SW：', await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).map((r) => r.scope)));
await ctx.close(); await host.context().browser().close();
caddy.kill(); old.kill();
console.log('MIGRATION OK');
process.exit(0);
