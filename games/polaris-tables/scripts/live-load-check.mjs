import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chromium' });
for (const g of ['swim', 'pig', 'bell']) {
  const p = await (await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })).newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(`https://playground.polaris-vi.org/${g}/`);
  await p.getByTestId('tutorial').waitFor();
  await p.getByTestId('tutorial-next').click();
  await p.getByTestId('tutorial-skip').click();
  await p.getByTestId('nickname').fill('实测');
  await p.getByTestId('create-room').click();
  await p.getByTestId('add-bot-normal').click();
  await p.getByTestId('start').click();
  await p.getByTestId('game-page').waitFor();
  await p.waitForTimeout(2500);
  console.log(g, '开局正常', errs.length ? `页面错误: ${errs.join('; ')}` : '无页面错误');
  await p.getByTestId('leave-game').click({ timeout: 3000 }).catch(() => {});
  await p.waitForTimeout(400);
}
await b.close();
