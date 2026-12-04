#!/usr/bin/env node
/**
 * 部署辅助脚本（无第三方依赖，`node scripts/deploy.mjs <命令>`）。
 *
 *   node scripts/deploy.mjs secret     生成一个随机的 SESSION_SECRET
 *   node scripts/deploy.mjs env        生成/更新 .env（自动填入随机 SESSION_SECRET）
 *   node scripts/deploy.mjs check      部署前自检：构建产物、端口、关键环境变量
 *   node scripts/deploy.mjs ip         打印局域网地址，方便同一 WiFi 下的手机加入
 *   node scripts/deploy.mjs systemd    输出 systemd 服务单元（非 Docker 部署用）
 */

import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const command = process.argv[2] ?? 'check';

function newSecret() {
  return randomBytes(48).toString('hex');
}

function log(message) {
  process.stdout.write(`${message}\n`);
}

/* ------------------------------- secret ------------------------------- */
if (command === 'secret') {
  log(newSecret());
  process.exit(0);
}

/* --------------------------------- env -------------------------------- */
if (command === 'env') {
  const envPath = path.join(root, '.env');
  const examplePath = path.join(root, '.env.example');
  const secret = newSecret();

  let content = existsSync(envPath)
    ? readFileSync(envPath, 'utf8')
    : readFileSync(examplePath, 'utf8');

  if (/^SESSION_SECRET=.*$/m.test(content)) {
    content = content.replace(/^SESSION_SECRET=.*$/m, `SESSION_SECRET=${secret}`);
  } else {
    content += `\nSESSION_SECRET=${secret}\n`;
  }
  if (/^NODE_ENV=.*$/m.test(content)) {
    content = content.replace(/^NODE_ENV=.*$/m, 'NODE_ENV=production');
  }

  writeFileSync(envPath, content, 'utf8');
  log(`✅ 已写入 ${path.relative(root, envPath)}（SESSION_SECRET 已随机生成）`);
  log('   docker compose 会自动读取这个文件。');
  process.exit(0);
}

/* -------------------------------- check ------------------------------- */
if (command === 'check') {
  const checks = [];

  const clientDist = path.join(root, 'packages/client/dist/index.html');
  const serverDist = path.join(root, 'packages/server/dist/index.js');
  const sharedDist = path.join(root, 'packages/shared/dist/index.js');

  checks.push([
    'shared 已构建',
    existsSync(sharedDist),
    '运行 npm run build',
  ]);
  checks.push([
    'server 已构建',
    existsSync(serverDist),
    '运行 npm run build',
  ]);
  checks.push([
    'client 已构建（含 index.html）',
    existsSync(clientDist),
    '运行 npm run build:shared && npx vite build --config packages/client/vite.config.ts packages/client',
  ]);
  checks.push(['Dockerfile 存在', existsSync(path.join(root, 'Dockerfile')), '']);
  checks.push([
    'docker-compose.yml 存在',
    existsSync(path.join(root, 'docker-compose.yml')),
    '',
  ]);

  const envPath = path.join(root, '.env');
  const envExists = existsSync(envPath);
  checks.push(['.env 已创建', envExists, '运行 node scripts/deploy.mjs env']);

  let secretOk = false;
  if (envExists) {
    const env = readFileSync(envPath, 'utf8');
    const match = /^SESSION_SECRET=(.*)$/m.exec(env);
    const value = match?.[1]?.trim() ?? '';
    secretOk = value.length >= 32 && !value.includes('change-me') && !value.includes('dev-only');
  }
  checks.push([
    '.env 中的 SESSION_SECRET 已是随机长字符串',
    secretOk,
    '运行 node scripts/deploy.mjs env 重新生成',
  ]);

  log('\n部署前自检\n' + '─'.repeat(52));
  let allOk = true;
  for (const [label, pass, hint] of checks) {
    log(`${pass ? '✅' : '❌'}  ${label}${pass || !hint ? '' : `   → ${hint}`}`);
    if (!pass) allOk = false;
  }
  log('─'.repeat(52));
  log(allOk ? '全部通过，可以部署了。\n' : '还有未完成项，请先处理上面标 ❌ 的部分。\n');
  process.exit(allOk ? 0 : 1);
}

/* ---------------------------------- ip -------------------------------- */
if (command === 'ip') {
  const port = process.env.PORT ?? '3000';
  const addresses = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const item of list ?? []) {
      if (item.family === 'IPv4' && !item.internal) addresses.push(item.address);
    }
  }
  log('\n同一 WiFi 下的手机可以用这些地址加入：');
  for (const address of addresses) log(`   http://${address}:${port}`);
  log('\n（公网对战需要部署到服务器或使用内网穿透，见 README「互联网部署」）\n');
  process.exit(0);
}

/* ------------------------------- systemd ------------------------------ */
if (command === 'systemd') {
  const user = process.env.USER ?? 'ubuntu';
  log(`# 非 Docker 部署：把下面内容保存为 /etc/systemd/system/bluff-cards.service
# 然后执行：
#   sudo systemctl daemon-reload
#   sudo systemctl enable --now bluff-cards
#   sudo systemctl status bluff-cards
#   journalctl -u bluff-cards -f        # 看日志

[Unit]
Description=Bluff Cards 吹牛扑克
After=network.target

[Service]
Type=simple
User=${user}
WorkingDirectory=${root}
EnvironmentFile=${root}/.env
Environment=NODE_ENV=production
Environment=PORT=3000
Environment=HOST=0.0.0.0
Environment=SERVE_CLIENT_DIR=${root}/packages/client/dist
ExecStart=/usr/bin/env node ${root}/packages/server/dist/index.js
Restart=always
RestartSec=3
# 崩溃时可抓取堆栈
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
`);
  process.exit(0);
}

log(`未知命令：${command}
可用命令：
  secret    生成随机 SESSION_SECRET
  env       生成/更新 .env（自动填入随机密钥）
  check     部署前自检
  ip        打印局域网访问地址
  systemd   输出 systemd 服务单元`);
process.exit(1);
