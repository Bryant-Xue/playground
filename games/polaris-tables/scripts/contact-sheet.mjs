/** 把几张截图拼成一张（看效果用）：node scripts/contact-sheet.mjs 输出.png 列数 图1 图2 ... */
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
const [outPath, cols, ...files] = process.argv.slice(2);
const b = await chromium.launch({ channel: 'chromium' });
const p = await b.newPage({ viewport: { width: 1400, height: 100 } });
await p.setContent(`<body style="margin:0;background:#111;display:grid;grid-template-columns:repeat(${cols},1fr);gap:6px;padding:6px;font:13px sans-serif;color:#fff">${files.map((f) => `<figure style="margin:0"><img src="data:image/png;base64,${readFileSync(f).toString('base64')}" style="width:100%;display:block"><figcaption style="text-align:center">${f.split('/').pop()}</figcaption></figure>`).join('')}</body>`);
await p.screenshot({ path: outPath, fullPage: true });
await b.close();
