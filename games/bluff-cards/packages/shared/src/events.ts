/**
 * Bluff Cards - 事件与网络消息类型定义
 *
 * 所有 Socket.IO 消息都在这里集中声明，客户端与服务端共享同一份契约。
 */

import type {
  GiftKind,
  Card,
  GameConfig,
  GameError,
  GameResult,
  GameView,
  PlayResolution,
  Rank,
  RoomSnapshot,
} from './types.js';

/* -------------------------------------------------------------------------- */
/*                              客户端 -> 服务端                               */
/* -------------------------------------------------------------------------- */

export interface CreateRoomPayload {
  nickname: string;
  config?: Partial<GameConfig>;
}

export interface JoinRoomPayload {
  roomCode: string;
  nickname: string;
}

/** 断线重连 / 刷新页面恢复身份 */
export interface ResumePayload {
  roomCode: string;
  playerId: string;
  sessionToken: string;
}

export interface UpdateConfigPayload {
  config: Partial<GameConfig>;
}

export interface KickPlayerPayload {
  playerId: string;
}

export interface PlayCardsPayload {
  /** 要打出的手牌 id 列表（至少 1 张；本局不限制单次出牌张数） */
  cardIds: string[];
  /** 公开宣称的点数 */
  claimedRank: Rank;
  /**
   * 客户端生成的幂等键。同一请求重复提交时服务端只处理一次，
   * 用于抵御网络重试造成的重复出牌。
   */
  requestId?: string;
}

export interface GiftPayload {
  targetId: string;
  kind: GiftKind;
}
export interface ChatPayload {
  /** QUICK_PHRASES 的下标（不带对象的快捷语）；发送对人吐槽时填 -1 */
  phrase: number;
  /** 对某位玩家吐槽：TAUNT_PHRASES 的下标 */
  taunt?: number;
  targetId?: string;
}
/** 打字对「AI 大模型」玩家说话（她会回复） */
export interface TalkPayload {
  targetId: string;
  text: string;
}
export interface GiftEvent {
  id: string;
  fromId: string;
  targetId: string;
  kind: GiftKind;
}
export interface ChatEvent {
  id: string;
  fromId: string;
  /** QUICK_PHRASES 的下标；AI 大模型玩家自己说的话为 -1 */
  phrase: number;
  /** 自由文本：AI 大模型玩家说的话，或玩家打字对 AI 大模型玩家说的话 */
  text?: string;
  /** 说话对象（对人吐槽 / 对鲸鱼娘说话时有） */
  targetId?: string;
  /** TAUNT_PHRASES 的下标 */
  taunt?: number;
}

/** 客户端 -> 服务端事件表 */
export interface ClientToServerEvents {
  'room:create': (
    payload: CreateRoomPayload,
    ack: (res: AckResponse<JoinResult>) => void,
  ) => void;
  'room:join': (
    payload: JoinRoomPayload,
    ack: (res: AckResponse<JoinResult>) => void,
  ) => void;
  'room:resume': (
    payload: ResumePayload,
    ack: (res: AckResponse<JoinResult>) => void,
  ) => void;
  'room:leave': (ack?: (res: AckResponse<null>) => void) => void;
  'player:gift': (payload: GiftPayload, ack: (res: AckResponse<null>) => void) => void;
  'player:chat': (payload: ChatPayload, ack: (res: AckResponse<null>) => void) => void;
  'player:talk': (payload: TalkPayload, ack: (res: AckResponse<null>) => void) => void;
  'room:config': (
    payload: UpdateConfigPayload,
    ack: (res: AckResponse<RoomSnapshot>) => void,
  ) => void;
  'room:kick': (
    payload: KickPlayerPayload,
    ack: (res: AckResponse<null>) => void,
  ) => void;
  /** 房主添加一名电脑玩家 */
  'room:addBot': (
    payload: { level: 'easy' | 'normal' | 'hard' | 'ai' },
    ack: (res: AckResponse<RoomSnapshot>) => void,
  ) => void;
  'room:close': (ack?: (res: AckResponse<null>) => void) => void;
  'room:start': (ack: (res: AckResponse<RoomSnapshot>) => void) => void;
  'player:ready': (
    payload: { ready: boolean },
    ack: (res: AckResponse<RoomSnapshot>) => void,
  ) => void;
  'game:play': (
    payload: PlayCardsPayload,
    ack: (res: AckResponse<GameView>) => void,
  ) => void;
  'game:challenge': (ack: (res: AckResponse<GameView>) => void) => void;
  'game:decline': (ack: (res: AckResponse<GameView>) => void) => void;
  /** 跟牌阶段选择「不出」 */
  'game:pass': (ack: (res: AckResponse<GameView>) => void) => void;
  /** 对局结束后回到房间等待界面（房主） */
  'game:returnToLobby': (ack: (res: AckResponse<RoomSnapshot>) => void) => void;
}

export interface JoinResult {
  room: RoomSnapshot;
  /** 玩家唯一 id，客户端需持久化以支持断线重连 */
  playerId: string;
  /** 会话令牌，客户端需持久化；刷新页面后用它恢复身份 */
  sessionToken: string;
  /** 若房间正在对局中，附带当前游戏视图 */
  game: GameView | null;
  /** 服务端时间戳 */
  serverNow: number;
}

export type AckResponse<T> =
  | { ok: true; data: T }
  | { ok: false; error: GameError };

/* -------------------------------------------------------------------------- */
/*                              服务端 -> 客户端                               */
/* -------------------------------------------------------------------------- */

/** 公开的出牌声明（不含真实牌面） */
export interface PublicPlay {
  playerId: string;
  claimedRank: Rank;
  claimedCount: number;
  at: number;
}

export interface ChallengeWindowInfo {
  playerId: string;
  claimedRank: Rank;
  claimedCount: number;
  eligiblePlayerIds: string[];
  deadline: number;
  serverNow: number;
}

export type RuleEvent =
  /** 发牌完成（仅含自己的手牌与总量统计） */
  | {
      type: 'GAME_STARTED';
      order: string[];
      handSize: number;
      discardedCount: number;
      /** 随机选出的第一个出牌者 */
      firstPlayerId?: string | null;
    }
  /** 某玩家出牌（真实牌面绝不出现在此事件中） */
  | { type: 'CARDS_PLAYED'; play: PublicPlay; pileCount: number }
  /** 质疑窗口开启 */
  | { type: 'CHALLENGE_OPENED'; window: ChallengeWindowInfo }
  /** 某玩家放弃质疑 */
  | { type: 'CHALLENGE_DECLINED'; playerId: string }
  /** 有人揭牌，窗口锁定 */
  | { type: 'CHALLENGE_MADE'; challengerId: string; targetId: string }
  /** 无人质疑，出牌进入牌堆 */
  | { type: 'NO_CHALLENGE'; playerId: string; pileCount: number }
  /** 揭牌结果（公开真实牌面） */
  | { type: 'REVEALED'; resolution: PlayResolution; pileCount: number; serverNow: number }
  /** 牌堆被收走 */
  | {
      type: 'PILE_COLLECTED';
      collectorId: string;
      count: number;
      handSize: number;
    }
  /** 回合转移 */
  | { type: 'TURN_CHANGED'; playerId: string; deadline: number | null }
  /** 某玩家选择不出（跳过本轮） */
  | { type: 'PLAYER_PASSED'; playerId: string }
  /** 除最后出牌者外所有人都不出：牌堆进入弃牌堆、不再参与本局，由他重新起手 */
  | { type: 'PILE_BURNED'; count: number; burnedCount: number; starterId: string }
  /** 玩家出局（打完全部手牌） */
  | { type: 'PLAYER_FINISHED'; playerId: string }
  /** 玩家超时被系统自动出牌 */
  | { type: 'AUTO_PLAYED'; playerId: string }
  /** 玩家在对局中离开（主动退出 / 断线超时），其手牌移出本局 */
  | { type: 'PLAYER_LEFT'; playerId: string; nickname: string }
  /** 对局结束 */
  | { type: 'GAME_OVER'; result: GameResult }
  /** 对局被清空（房主结束本局返回房间），客户端应清除对局界面 */
  | { type: 'GAME_RESET' }
  /** 操作被拒绝（仅发给发起者） */
  | { type: 'ACTION_REJECTED'; error: GameError };

/** 服务端 -> 客户端事件表 */
export interface ServerToClientEvents {
  /** 房间状态变化（玩家加入/退出/准备/配置变更） */
  'room:state': (room: RoomSnapshot) => void;
  /** 房间被关闭 */
  'room:closed': (payload: { reason: string }) => void;
  /** 被房主移出房间 */
  'room:kicked': () => void;
  'player:gift': (payload: GiftEvent) => void;
  'player:chat': (payload: ChatEvent) => void;
  /** 游戏状态（完整视图，随规则事件一起下发） */
  'game:state': (view: GameView) => void;
  /** 规则事件，用于播放动画与提示 */
  'game:event': (event: RuleEvent) => void;
  /** 错误提示 */
  'app:error': (error: GameError) => void;
}

/** Socket.IO 的 InterServerEvents / SocketData */
export interface InterServerEvents {
  ping: () => void;
}

export interface SocketData {
  playerId?: string;
  roomCode?: string;
}

/* -------------------------------------------------------------------------- */
/*                                  工具类型                                   */
/* -------------------------------------------------------------------------- */

export type { Card, GameView, RoomSnapshot, PlayResolution, GameResult };
