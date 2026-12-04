/**
 * 服务端健壮性测试：操作频率限制、错误处理、生命周期。
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig, loadDotEnv } from '../src/config.js';
import { cryptoRng, newRoomCode, newSessionToken, safeEqual } from '../src/ids.js';
import { createApp, type AppInstance } from '../src/index.js';
import { sanitizeConfig } from '../src/room.js';
import { createTestClient, sleep, type TestClient } from './helpers.js';

describe('随机与会话工具', () => {
  it('房间码只使用不易混淆的字符集，且长度固定为 6', () => {
    for (let index = 0; index < 200; index += 1) {
      const code = newRoomCode();
      expect(code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
    }
  });

  it('房间码具有足够的随机性（2000 次抽样几乎不重复）', () => {
    const codes = new Set<string>();
    for (let index = 0; index < 2000; index += 1) codes.add(newRoomCode());
    expect(codes.size).toBeGreaterThan(1990);
  });

  it('会话令牌为 256 位十六进制字符串', () => {
    const token = newSessionToken();
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(newSessionToken()).not.toBe(token);
  });

  it('CSPRNG 均匀分布在 [0,1)', () => {
    let min = 1;
    let max = 0;
    let sum = 0;
    const samples = 20_000;
    for (let index = 0; index < samples; index += 1) {
      const value = cryptoRng();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
      min = Math.min(min, value);
      max = Math.max(max, value);
      sum += value;
    }
    const mean = sum / samples;
    expect(mean).toBeGreaterThan(0.48);
    expect(mean).toBeLessThan(0.52);
    expect(min).toBeLessThan(0.01);
    expect(max).toBeGreaterThan(0.99);
  });

  it('恒定时间比较行为正确', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'ab')).toBe(false);
    expect(safeEqual('', '')).toBe(true);
  });
});

describe('配置清洗', () => {
  it('丢弃未知字段与错误类型', () => {
    const result = sanitizeConfig({
      deckCount: 3,
      dealMode: 'evil',
      enabledRanks: ['A', 'K'],
      somethingElse: true,
      enableSmallJoker: 'yes',
    } as never);
    expect(result).toEqual({ deckCount: 3, enabledRanks: ['A', 'K'] });
  });

  it('数值被收敛到合法范围', () => {
    expect(sanitizeConfig({ deckCount: 999 }).deckCount).toBe(10);
    expect(sanitizeConfig({ deckCount: -5 }).deckCount).toBe(1);
  });

  it('非对象输入返回空补丁', () => {
    expect(sanitizeConfig(undefined)).toEqual({});
    expect(sanitizeConfig(null as never)).toEqual({});
  });
});

describe('环境变量加载', () => {
  it('缺省时有安全默认值', () => {
    // 传 {} 表示「什么都没有」，避免依赖运行环境里真实存在的变量
    const config = loadConfig({});
    expect(config.port).toBe(3000);
    expect(config.host).toBe('0.0.0.0');
    expect(config.nodeEnv).toBe('development');
    expect(config.disconnectGraceMs).toBe(60_000);
    expect(config.roomIdleTtlMs).toBe(30 * 60 * 1000);
  });

  it('非法数值回落到默认值而不是导致 NaN', () => {
    const config = loadConfig({ PORT: 'abc', DISCONNECT_GRACE_MS: '' });
    expect(Number.isNaN(config.port)).toBe(false);
    expect(config.disconnectGraceMs).toBe(60_000);
  });

  it('CORS_ORIGIN 解析为白名单数组', () => {
    const config = loadConfig({ CORS_ORIGIN: 'https://a.com, https://b.com' });
    expect(config.corsOrigin).toEqual(['https://a.com', 'https://b.com']);
  });
});

describe('频率限制与健壮性', () => {
  let instance: AppInstance;
  let url: string;
  const clients: TestClient[] = [];

  beforeAll(async () => {
    // 单独起一个严格限流的实例
    const config = loadConfig({
      NODE_ENV: 'test',
      RATE_LIMIT_MAX: '12',
      RATE_LIMIT_WINDOW_MS: '60000',
      DISCONNECT_GRACE_MS: '600',
      MAX_ROOMS_PER_IP: '0',
    });
    instance = createApp({ config, serveClient: false });
    await new Promise<void>((resolve) => {
      instance.httpServer.listen(0, '127.0.0.1', () => resolve());
    });
    const address = instance.httpServer.address();
    url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
  });

  afterEach(() => {
    for (const client of clients) client.disconnect();
    clients.length = 0;
  });

  afterAll(async () => {
    await instance.close();
  });

  it('超过频率上限的操作被拒绝，并返回 RATE_LIMITED', async () => {
    const client = await createTestClient(url, '刷子');
    clients.push(client);
    await client.createRoom();

    let limited = false;
    for (let index = 0; index < 60; index += 1) {
      const response = await client.tryCall('player:ready', { ready: index % 2 === 0 });
      if (!response.ok && response.error.code === 'RATE_LIMITED') {
        limited = true;
        break;
      }
    }
    expect(limited).toBe(true);
    // 被限流后会收到明确提示，而不是静默失败。
    // app:error 与 ack 是两条独立的消息，因此这里等待它到达。
    await client.waitFor(
      () => client.errors.some((error) => error.code === 'RATE_LIMITED'),
      '限流提示',
    );
  });

  it('限流只影响发起者本人', async () => {
    const noisy = await createTestClient(url, '吵闹的人');
    const quiet = await createTestClient(url, '安静的人');
    clients.push(noisy, quiet);
    await noisy.createRoom();

    for (let index = 0; index < 40; index += 1) {
      await noisy.tryCall('player:ready', { ready: index % 2 === 0 });
    }

    // 另一位玩家的操作不受影响
    const quietClient = await createTestClient(url, '正常玩家');
    clients.push(quietClient);
    const created = await quietClient.createRoom();
    expect(created.room.code).toMatch(/^[A-Z0-9]{6}$/);
  });

  it('健康检查返回房间数量与运行时间', async () => {
    const response = await fetch(`${url}/healthz`);
    expect(response.ok).toBe(true);
    const body = (await response.json()) as { ok: boolean; rooms: number; now: number };
    expect(body.ok).toBe(true);
    expect(typeof body.rooms).toBe('number');
    expect(Math.abs(body.now - Date.now())).toBeLessThan(5000);
  });

  it('房间查询接口对不存在的房间返回 404', async () => {
    const response = await fetch(`${url}/api/room/ZZZZZZ`);
    expect(response.status).toBe(404);
  });

  it('房间查询接口对存在的房间返回人数', async () => {
    const client = await createTestClient(url, '房主');
    clients.push(client);
    const created = await client.createRoom();
    const response = await fetch(`${url}/api/room/${created.room.code}`);
    expect(response.ok).toBe(true);
    const body = (await response.json()) as { playerCount: number; status: string };
    expect(body.playerCount).toBe(1);
    expect(body.status).toBe('waiting');
  });

  it('超大请求体不会导致进程崩溃', async () => {
    const client = await createTestClient(url, '攻击者');
    clients.push(client);
    await client.createRoom();
    const huge = 'x'.repeat(500_000);
    const response = await client.tryCall('room:config', { config: { nickname: huge } });
    // 无论被拒绝还是被清洗，服务端都必须保持可用
    expect(response).toBeDefined();
    const health = await fetch(`${url}/healthz`);
    expect(health.ok).toBe(true);
  });

  it('非法事件负载不会让服务端崩溃', async () => {
    const client = await createTestClient(url, '捣乱的人');
    clients.push(client);
    await client.createRoom();

    const payloads: unknown[] = [null, 42, 'string', [], { cardIds: 'not-an-array' }];
    for (const payload of payloads) {
      const response = await client.tryCall('game:play', payload);
      expect(response.ok).toBe(false);
    }
    await sleep(50);
    const health = await fetch(`${url}/healthz`);
    expect(health.ok).toBe(true);
  });
});

describe('.env 文件加载', () => {
  it('解析 KEY=value、忽略注释与空行，并保留已注入的环境变量', async () => {
    const { mkdtempSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const nodePath = await import('node:path');

    const dir = mkdtempSync(nodePath.join(tmpdir(), 'bluff-env-'));
    const file = nodePath.join(dir, '.env');
    writeFileSync(
      file,
      [
        '# 注释行',
        '',
        'PORT=4321',
        'SESSION_SECRET="quoted-secret"',
        "CORS_ORIGIN='https://a.com'",
        'ALREADY_SET=from-file',
        'MALFORMED_LINE',
        'EMPTY_VALUE=',
      ].join('\n'),
      'utf8',
    );

    const env: NodeJS.ProcessEnv = { ALREADY_SET: 'from-shell' };
    const result = loadDotEnv(env, file);

    expect(result.loaded).toBe(file);
    expect(env.PORT).toBe('4321');
    expect(env.SESSION_SECRET).toBe('quoted-secret');
    expect(env.CORS_ORIGIN).toBe('https://a.com');
    // 已由 shell 注入的值不被文件覆盖
    expect(env.ALREADY_SET).toBe('from-shell');
    // 没有值的行不会写入空串
    expect(env.EMPTY_VALUE).toBeUndefined();
    expect(result.keys).toContain('PORT');
  });

  it('文件不存在时安全返回', () => {
    const result = loadDotEnv({}, '/definitely/not/here/.env');
    expect(result.loaded).toBeNull();
    expect(result.keys).toEqual([]);
  });

  it('通过 loadConfig 端到端生效', async () => {
    const { mkdtempSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const nodePath = await import('node:path');

    const dir = mkdtempSync(nodePath.join(tmpdir(), 'bluff-env2-'));
    const file = nodePath.join(dir, '.env');
    writeFileSync(file, 'PORT=4567\nDISCONNECT_GRACE_MS=12345\n', 'utf8');

    const env: NodeJS.ProcessEnv = {};
    loadDotEnv(env, file);
    const config = loadConfig(env);
    expect(config.port).toBe(4567);
    expect(config.disconnectGraceMs).toBe(12345);
  });
});
