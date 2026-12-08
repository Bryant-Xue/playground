/**
 * 原神七圣召唤官方分享码编解码器（锁定 v7.1.0）：
 *  - 使用 @gi-tcg/assets-manager@0.21.0 的 share_id.json（覆盖 147 角色 + 482 行动牌 = 629 映射）
 *  - 兼容原神客户端与 Piovium 的 51 字节 Base64 + 掩码字节 + 交织 12-bit 打包 + 屏蔽词避让编码
 *  - 解码后强制通过 validateDeck(deck, catalog) 校验合法性
 */
import type { DeckShareDecodeResult, DeckShareEncodeResult, DeckSpec } from '@gitcg/shared';
import type { GitcgCatalog } from './cardCatalog.js';
import { validateDeck } from './deckValidator.js';

const BLOCK_WORDS = [
  'ntr', 'nzi', 'slm', 'hjd', 'jjj', 'sb', 'djb', 'rbq', 'xjp', 'xdd',
  'yaoi', 'yiffy', 'porn', 'fuck', 'shit', 'cunt', 'nigg', 'fag', 'kys',
];
const BLOCK_WORDS_RE = new RegExp(
  BLOCK_WORDS.map((w) => w.split('').join('[+/]*')).join('|'),
  'i',
);

export function decodeRawShareIds(src: string): number[] {
  const normalized = String(src ?? '').trim();
  if (!normalized || !/^[A-Za-z0-9+/=]+$/.test(normalized)) {
    throw new Error('分享码格式无效：包含非法字符');
  }
  const buf = Buffer.from(normalized, 'base64');
  if (buf.length !== 51) {
    throw new Error(`分享码长度无效（期望 51 字节，实际 ${buf.length} 字节）`);
  }
  // 校验标准 base64 规范，拒绝截断或尾随噪声
  if (buf.toString('base64') !== normalized) {
    throw new Error('分享码 Base64 校验失败');
  }
  const last = buf[50]!;
  const reordered = new Array<number>(51).fill(0);
  for (let i = 0; i < 25; i += 1) {
    reordered[i] = (buf[2 * i]! - last) & 0xff;
    reordered[i + 25] = (buf[2 * i + 1]! - last) & 0xff;
  }
  const result: number[] = [];
  for (let i = 0; i < 17; i += 1) {
    const b0 = reordered[i * 3]!;
    const b1 = reordered[i * 3 + 1]!;
    const b2 = reordered[i * 3 + 2]!;
    result.push((b0 << 4) + (b1 >> 4));
    result.push(((b1 & 0x0f) << 8) + b2);
  }
  result.pop(); // 34th padding slot
  return result;
}

export function encodeRawShareIds(arr: readonly number[]): string {
  if (arr.length !== 33) {
    throw new Error(`分享码原始槽位数量无效：必须为 33 项，实际 ${arr.length}`);
  }
  const padded = [...arr, 0];
  const reordered: number[] = [];
  for (let i = 0; i < 17; i += 1) {
    const v0 = padded[i * 2]!;
    const v1 = padded[i * 2 + 1]!;
    if (!Number.isInteger(v0) || v0 < 0 || v0 > 0xfff || !Number.isInteger(v1) || v1 < 0 || v1 > 0xfff) {
      throw new Error('分享码 ID 超出 12-bit 编码范围');
    }
    reordered.push(v0 >> 4);
    reordered.push(((v0 & 0x0f) << 4) + (v1 >> 8));
    reordered.push(v1 & 0xff);
  }

  const out = Buffer.alloc(51);
  for (let last = 0; last < 256; last += 1) {
    for (let i = 0; i < 25; i += 1) {
      out[2 * i] = (reordered[i]! + last) & 0xff;
      out[2 * i + 1] = (reordered[i + 25]! + last) & 0xff;
    }
    out[50] = last;
    const encoded = out.toString('base64');
    if (!BLOCK_WORDS_RE.test(encoded)) {
      return encoded;
    }
  }
  throw new Error('无法生成不含屏蔽词的分享码');
}

export function encodeDeckShareCode(deck: DeckSpec, catalog: GitcgCatalog): DeckShareEncodeResult {
  const check = validateDeck(deck, catalog);
  if (!check.ok) {
    throw new Error(check.message ?? '牌组不合法，无法生成分享码');
  }
  const orderedIds = [...deck.characters, ...deck.cards];
  const shareIds = orderedIds.map((defId) => {
    const sid = catalog.defIdToShareId.get(defId);
    if (typeof sid !== 'number') {
      throw new Error(`卡牌 ${defId} 在 v7.1.0 标准分享码映射中不存在`);
    }
    return sid;
  });
  return {
    code: encodeRawShareIds(shareIds),
    format: 'official-genshin-v7.1.0',
  };
}

export function decodeDeckShareCode(code: string, catalog: GitcgCatalog): DeckShareDecodeResult {
  const shareIds = decodeRawShareIds(code);
  const defIds = shareIds.map((sid) => {
    const defId = catalog.shareIdToDefId.get(sid);
    if (typeof defId !== 'number') {
      throw new Error(`分享码包含未知或非当前版本的卡牌槽位 #${sid}`);
    }
    return defId;
  });
  const deck: DeckSpec = {
    characters: defIds.slice(0, 3),
    cards: defIds.slice(3, 33),
  };
  const validation = validateDeck(deck, catalog);
  return {
    deck,
    validation,
    format: 'official-genshin-v7.1.0',
  };
}
