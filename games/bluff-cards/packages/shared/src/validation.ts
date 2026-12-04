/**
 * 服务端与客户端共用的输入校验（昵称、房间码等）。
 *
 * 把校验放在共享模块，可以让客户端即时提示、服务端强制拒绝，两者规则一致。
 */

/** 房间码字符集：去掉了容易混淆的 0/O/1/I，方便口头传播 */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 6;

export const NICKNAME_MIN = 1;
export const NICKNAME_MAX = 12;

const ROOM_CODE_PATTERN = new RegExp(
  `^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`,
);

/** 房间码格式校验 */
export function isValidRoomCode(code: string): boolean {
  return ROOM_CODE_PATTERN.test(code);
}

/** 规整房间码：去空格、转大写 */
export function normalizeRoomCode(code: string): string {
  return code.replace(/\s+/g, '').toUpperCase();
}

export interface NicknameValidation {
  valid: boolean;
  /** 规整后的昵称（去除首尾空格、压缩连续空格） */
  value: string;
  error?: string;
}

/** 昵称校验：1~12 个字符，禁止控制字符与尖括号；过长会被静默截断 */
export function validateNickname(raw: string): NicknameValidation {
  const cleaned = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length < NICKNAME_MIN) {
    return { valid: false, value: cleaned, error: '请输入昵称' };
  }
  // 超长昵称直接截断而不是拒绝，减少玩家进入游戏的阻力
  return { valid: true, value: cleaned.slice(0, NICKNAME_MAX) };
}

/** 生成随机房间码（使用注入的随机源，便于测试） */
export function generateRoomCode(rng: () => number = Math.random): string {
  let code = '';
  for (let index = 0; index < ROOM_CODE_LENGTH; index += 1) {
    code += ROOM_CODE_ALPHABET[Math.floor(rng() * ROOM_CODE_ALPHABET.length)];
  }
  return code;
}
