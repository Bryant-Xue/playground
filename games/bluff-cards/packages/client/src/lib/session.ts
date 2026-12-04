/**
 * 会话持久化。
 *
 * 使用 sessionStorage 而不是 localStorage：
 *  - 刷新页面后仍然能恢复席位（满足「刷新后恢复对局」的需求）
 *  - 关闭标签页后自动清理，避免同一台设备长期占用房间席位
 */

const KEY = 'bluff-cards:session';

export interface StoredSession {
  playerId: string;
  sessionToken: string;
  roomCode: string;
  nickname: string;
}

export function saveSession(session: StoredSession): void {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(session));
  } catch {
    // 隐私模式下 sessionStorage 可能不可用：不影响游戏进行
  }
}

export function loadSession(): StoredSession | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSession>;
    if (
      typeof parsed.playerId !== 'string' ||
      typeof parsed.sessionToken !== 'string' ||
      typeof parsed.roomCode !== 'string' ||
      typeof parsed.nickname !== 'string'
    ) {
      return null;
    }
    return {
      playerId: parsed.playerId,
      sessionToken: parsed.sessionToken,
      roomCode: parsed.roomCode,
      nickname: parsed.nickname,
    };
  } catch {
    return null;
  }
}

export function clearSession(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // 忽略
  }
}

/** 记住上次使用的昵称（localStorage，跨标签页保留） */
const NICKNAME_KEY = 'bluff-cards:nickname';

export function saveNickname(nickname: string): void {
  try {
    window.localStorage.setItem(NICKNAME_KEY, nickname);
  } catch {
    // 忽略
  }
}

export function loadNickname(): string {
  try {
    return window.localStorage.getItem(NICKNAME_KEY) ?? '';
  } catch {
    return '';
  }
}
