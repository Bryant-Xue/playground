/** 本地保存：昵称、每个房间的会话（断线重连 / 刷新页面恢复身份）、教程是否看过 */
import { GAME } from '../game';

const NICK = 'polaris:nickname';
const SESSION = `polaris:${GAME}:session`;

export interface StoredSession {
  roomCode: string;
  playerId: string;
  sessionToken: string;
  savedAt: number;
}

function read<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
function write(key: string, value: unknown): void {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* 隐私模式 */
  }
}

export const storage = {
  nickname: () => read<string>(NICK) ?? '',
  setNickname: (v: string) => write(NICK, v),
  session: () => {
    const s = read<StoredSession>(SESSION);
    // 超过 6 小时的会话没意义了
    return s && Date.now() - s.savedAt < 6 * 3600_000 ? s : null;
  },
  setSession: (s: Omit<StoredSession, 'savedAt'> | null) => write(SESSION, s ? { ...s, savedAt: Date.now() } : null),
  tutorialSeen: () => read<boolean>(`polaris:${GAME}:tutorial`) === true,
  setTutorialSeen: () => write(`polaris:${GAME}:tutorial`, true),
};
