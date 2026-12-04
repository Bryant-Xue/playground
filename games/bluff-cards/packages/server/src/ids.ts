/**
 * 安全随机工具：会话令牌、玩家 id、房间码生成。
 *
 * 全部使用 Node 的 CSPRNG（crypto.randomBytes / crypto.randomInt），
 * 保证玩家 id 与会话令牌不可预测，房间码不可被暴力枚举。
 */

import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from '@bluff-cards/shared';

/** 玩家 id：UUID v4 */
export function newPlayerId(): string {
  return randomUUID();
}

/** 会话令牌：32 字节随机数（256 bit），十六进制表示 */
export function newSessionToken(): string {
  return randomBytes(32).toString('hex');
}

/**
 * 房间码：从去除了易混淆字符的字母表中均匀取样。
 *
 * 32^6 ≈ 10.7 亿种组合，远高于房间数量，避免被枚举。
 * 使用 crypto.randomInt 而非 Math.random，避免可预测的序列。
 */
export function newRoomCode(): string {
  let code = '';
  for (let index = 0; index < ROOM_CODE_LENGTH; index += 1) {
    code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
  }
  return code;
}

/**
 * 使用 CSPRNG 的 [0,1) 随机源，供洗牌算法使用。
 *
 * 洗牌是安全性关键路径（客户端不得预测牌序），
 * 因此这里不使用 Math.random。
 */
export function cryptoRng(): number {
  // 取 48 bit 精度，避免浮点误差导致分布偏移
  const buffer = randomBytes(6);
  const value =
    buffer[0]! * 2 ** 40 +
    buffer[1]! * 2 ** 32 +
    buffer[2]! * 2 ** 24 +
    buffer[3]! * 2 ** 16 +
    buffer[4]! * 2 ** 8 +
    buffer[5]!;
  return value / 2 ** 48;
}

/** 恒定时间字符串比较，避免时序侧信道 */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) {
    diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return diff === 0;
}
