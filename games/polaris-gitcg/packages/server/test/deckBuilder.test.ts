import { afterEach, describe, expect, it } from 'vitest';
import { PRESET_DECKS } from '@gitcg/shared';
import { io as connect, type Socket } from 'socket.io-client';
import { getCatalog } from '../src/cardCatalog.js';
import { validateDeck } from '../src/deckValidator.js';
import { createApp, type AppInstance } from '../src/index.js';

const apps: AppInstance[] = [];
const sockets: Socket[] = [];

afterEach(async () => {
  for (const s of sockets.splice(0)) s.close();
  for (const a of apps.splice(0)) await a.close();
});

describe('牌组合法性规则与牌组构筑服务端 API 测试', () => {
  const catalog = getCatalog();
  const base = PRESET_DECKS[0]!.deck;

  it('精确拦截各类非法构筑：人数、重复、非标准卡、超2张、双秘传、双祝圣、缺天赋角色、共鸣/阵营条件不足', () => {
    // 1. 角色数量不为 3
    expect(validateDeck({ characters: [1301, 1103], cards: base.cards }, catalog).code).toBe('INVALID_CHARACTER_COUNT');
    // 2. 重复角色
    expect(validateDeck({ characters: [1301, 1301, 1201], cards: base.cards }, catalog).code).toBe('DUPLICATE_CHARACTER');
    // 3. 不可构筑 PvE 角色（6601 若陀龙王）
    expect(validateDeck({ characters: [6601, 1103, 1201], cards: base.cards }, catalog).code).toBe('UNKNOWN_CHARACTER');
    // 4. 行动牌不足 30 张
    expect(validateDeck({ characters: base.characters, cards: base.cards.slice(0, 29) }, catalog).code).toBe('INVALID_CARD_COUNT');
    // 5. 同名行动牌超过 2 张
    expect(
      validateDeck({ characters: base.characters, cards: [...base.cards.slice(0, 27), 333001, 333001, 333001] }, catalog).code,
    ).toBe('COPY_LIMIT_EXCEEDED');
    // 6. 秘传牌最多 1 张（携带两张不同秘传）
    expect(
      validateDeck({ characters: base.characters, cards: [...base.cards.slice(0, 28), 330001, 330012] }, catalog).code,
    ).toBe('LEGEND_LIMIT_EXCEEDED');
    // 7. 祝圣牌最多 1 张同名
    expect(
      validateDeck({ characters: base.characters, cards: [...base.cards.slice(0, 28), 331004, 331004] }, catalog).code,
    ).toBe('COPY_LIMIT_EXCEEDED');
    // 8. 天赋牌对应角色不在阵容中（迪卢克天赋 213011 放入没有迪卢克的阵容）
    expect(
      validateDeck({ characters: [1101, 1401, 1202], cards: [...base.cards.slice(0, 29), 213011] }, catalog).code,
    ).toBe('MISSING_RELATED_CHARACTER');
    // 9. 元素共鸣不满足双元素条件（双冰共鸣 331101 放入仅有 1 冰阵容）
    expect(
      validateDeck({ characters: [1301, 1103, 1201], cards: [...base.cards.slice(0, 29), 331101] }, catalog).code,
    ).toBe('MISSING_RELATED_TAG');
    // 10. 阵营共鸣不满足条件（岩与契约 331802 需要 2 名璃月角色）
    expect(
      validateDeck({ characters: [1301, 1103, 1201], cards: [...base.cards.slice(0, 29), 331802] }, catalog).code,
    ).toBe('MISSING_RELATED_TAG');

    // 11. 满足条件时应校验通过（甘雨+凯亚双冰+芭芭拉 -> 可带 331101 交织之冰）
    expect(
      validateDeck({ characters: [1101, 1103, 1201], cards: [...base.cards.slice(0, 29), 331101] }, catalog).ok,
    ).toBe(true);
  });

  it('服务端 HTTP /api/catalog、/api/deck/{validate,encode,decode} 与自定义牌组建房校验', async () => {
    const app = createApp({ config: { rateLimitMax: 0, maxRoomsPerIp: 0, serveClientDir: '/nonexistent' } });
    apps.push(app);
    const port = await app.listen(0, '127.0.0.1');
    const url = `http://127.0.0.1:${port}`;

    const catRes = await fetch(`${url}/api/catalog`);
    expect(catRes.status).toBe(200);
    const catJson = (await catRes.json()) as { ok: boolean; catalog: { characters: unknown[]; actionCards: unknown[] } };
    expect(catJson.ok).toBe(true);
    expect(catJson.catalog.characters).toHaveLength(147);
    expect(catJson.catalog.actionCards).toHaveLength(482);

    const customDeck = {
      characters: [1101, 1103, 1201],
      cards: [...base.cards.slice(0, 29), 331101],
    };

    const valRes = await fetch(`${url}/api/deck/validate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ deck: customDeck }),
    });
    expect(((await valRes.json()) as { ok: boolean }).ok).toBe(true);

    const encRes = await fetch(`${url}/api/deck/encode`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ deck: customDeck }),
    });
    const encJson = (await encRes.json()) as { ok: boolean; data: { code: string } };
    expect(encJson.ok).toBe(true);

    const decRes = await fetch(`${url}/api/deck/decode`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: encJson.data.code }),
    });
    const decJson = (await decRes.json()) as { ok: boolean; data: { deck: typeof customDeck } };
    expect(decJson.ok).toBe(true);
    expect(decJson.data.deck).toEqual(customDeck);

    // Socket.IO 使用自定义牌组建房成功；使用非法牌组建房被拒绝
    const s = connect(url, { transports: ['websocket'], forceNew: true, reconnection: false });
    sockets.push(s);
    await new Promise<void>((resolve, reject) => {
      s.once('connect', () => resolve());
      s.once('connect_error', reject);
    });

    const badAck = await new Promise<{ ok: boolean }>((resolve) => {
      s.emit('room:create', { nickname: '测试员', deck: { characters: [1301], cards: [] } }, resolve);
    });
    expect(badAck.ok).toBe(false);

    const goodAck = await new Promise<{ ok: boolean }>((resolve) => {
      s.emit('room:create', { nickname: '测试员', deck: customDeck, deckName: '双冰构筑' }, resolve);
    });
    expect(goodAck.ok).toBe(true);
  });
});
