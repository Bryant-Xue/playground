// 把生产 Caddyfile 改写成本地测试版：http://127.0.0.1:8080，吹牛扑克 → 4300，大厅后端 → 4310
// 用法：node tools/local-caddyfile.mjs > /tmp/Caddyfile.local
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
let s = readFileSync(`${root}/deploy/Caddyfile`, 'utf8');
s = s.replace(/^playground\.polaris-vi\.org \{/m, '{\n\tadmin off\n\tauto_https off\n}\n\nhttp://127.0.0.1:8080 {')
  .replaceAll('127.0.0.1:3000', '127.0.0.1:4300')
  .replaceAll('127.0.0.1:3100', '127.0.0.1:4310')
  .replaceAll('/srv/playground-lobby/public', `"${root}/public"`)
  .replace(/\n\tlog \{[\s\S]*?\n\t\}\n/, '\n');
process.stdout.write(s);
