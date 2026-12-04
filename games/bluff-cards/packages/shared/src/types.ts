/**
 * Bluff Cards - 共享类型定义
 *
 * 本文件是整个项目唯一的「数据契约」来源，前端与服务端都从这里导入，
 * 从根本上避免两端对规则、字段含义的理解产生分歧。
 *
 * 设计原则：
 * 1. 所有网络消息都有明确的 TypeScript 类型。
 * 2. 真实牌面只在服务端存在；客户端拿到的视图类型（GameView）里
 *    根本不存在「其他玩家手牌」这一字段，因此不可能被前端作弊读取。
 */

/* -------------------------------------------------------------------------- */
/*                                  牌面定义                                   */
/* -------------------------------------------------------------------------- */

/** 普通牌点数（不含大小王）。顺序即展示与排序顺序。 */
export const RANKS = [
  'A',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  '10',
  'J',
  'Q',
  'K',
] as const;

export type Rank = (typeof RANKS)[number];

/** 点数 -> 排序权重（A 最小，K 最大） */
export const RANK_ORDER: Record<Rank, number> = RANKS.reduce(
  (acc, rank, index) => {
    acc[rank] = index;
    return acc;
  },
  {} as Record<Rank, number>,
);

/** 大小王。均为万能牌，可声明为任意普通点数。 */
export type JokerKind = 'small' | 'big';

/**
 * 一张实体扑克牌。
 *
 * 注意：本游戏不区分花色，`suit` 仅用于界面美观渲染，
 * 不参与任何规则判定（红桃 5 == 黑桃 5 == 点数 5）。
 */
export interface Card {
  /** 全局唯一 id，形如 `d0-r5-c1`（第 0 副牌 / 点数 5 / 第 1 张） */
  id: string;
  /** 所属牌副索引（0 起），仅用于保证牌库实体唯一性 */
  deck: number;
  /** 牌的类别：普通牌 / 小王 / 大王 */
  kind: 'normal' | JokerKind;
  /** 真实点数；大小王为 null（它没有点数，只有万能属性） */
  rank: Rank | null;
  /** 第几张同点数牌（0 起）；大小王为 0。仅用于 id 唯一化，不参与规则 */
  copy: number;
  /** 仅用于渲染的花色，不参与规则判定 */
  suit: Suit;
}

export type Suit = 'spade' | 'heart' | 'club' | 'diamond' | 'joker';

/** 判断是否万能牌（大小王）。 */
export function isWild(card: Card): boolean {
  return card.kind === 'small' || card.kind === 'big';
}

/**
 * 核心判定：这张牌能否支撑「我声明它是 rank」。
 * 普通牌必须真实点数相同；大小王为万能牌，永远成立。
 *
 * 这是服务端判断真话/谎话的唯一依据。
 */
export function cardSupportsClaim(card: Card, rank: Rank): boolean {
  if (isWild(card)) return true;
  return card.rank === rank;
}

/* -------------------------------------------------------------------------- */
/*                                  游戏配置                                   */
/* -------------------------------------------------------------------------- */

/** 发牌模式 */
export type DealMode =
  /** 等量随机发牌：洗牌后尽可能平均分配，多余牌移出本局 */
  | 'equal-random'
  /** 完全相同的手牌：所有玩家拿到完全一致的牌面与张数 */
  | 'identical';

/** 质疑窗口可选秒数 */
export const CHALLENGE_SECONDS_CHOICES = [5, 8, 10, 15, 20] as const;
export type ChallengeSeconds = (typeof CHALLENGE_SECONDS_CHOICES)[number];

/** 房间游戏配置（由房主设置） */
export interface GameConfig {
  /** 使用几副标准扑克牌（1~10），默认 2 */
  deckCount: number;
  /** 启用哪些点数（至少 1 个） */
  enabledRanks: Rank[];
  /** 是否启用小王（万能牌） */
  enableSmallJoker: boolean;
  /** 是否启用大王（万能牌） */
  enableBigJoker: boolean;
  /** 发牌模式，默认 equal-random */
  dealMode: DealMode;
  /** 质疑窗口秒数，默认 8 */
  challengeSeconds: number;
}

export const DEFAULT_GAME_CONFIG: GameConfig = {
  deckCount: 2,
  enabledRanks: [...RANKS],
  enableSmallJoker: true,
  enableBigJoker: true,
  dealMode: 'equal-random',
  challengeSeconds: 8,
};

/** 配置约束常量 */
export const CONFIG_LIMITS = {
  minDecks: 1,
  maxDecks: 10,
  minPlayers: 2,
  maxPlayers: 6,
  minChallengeSeconds: 5,
  maxChallengeSeconds: 20,
} as const;

/**
 * 配置校验 / 发牌预览结果。
 * 房间界面直接用它渲染「牌库总牌数 / 每手牌数 / 剩余牌数 / 是否合法」。
 */
export interface DealPreview {
  /** 牌库总张数 */
  deckSize: number;
  /** 参与本局的玩家人数 */
  playerCount: number;
  /** 每名玩家初始手牌张数；不合法时为 0 */
  handSize: number;
  /** 未参与发牌的剩余牌数（被移出本局） */
  leftover: number;
  /** 配置是否合法 */
  valid: boolean;
  /** 不合法原因（简体中文，可直接展示给玩家） */
  errors: string[];
  /** 警告（不阻止开始游戏） */
  warnings: string[];
}

/* -------------------------------------------------------------------------- */
/*                             房间 / 玩家 / 会话                              */
/* -------------------------------------------------------------------------- */

export type PlayerConnectionStatus = 'online' | 'offline';

/** 房间内的一名玩家 */
export interface RoomPlayer {
  /** 稳定且不可猜测的玩家 id（服务端生成） */
  id: string;
  nickname: string;
  isHost: boolean;
  isReady: boolean;
  status: PlayerConnectionStatus;
  joinedAt: number;
  /** 当前手牌数量（对局中） */
  cardCount: number;
  /** 是否电脑玩家（由房主添加，服务端托管） */
  isBot?: boolean;
  botLevel?: 'easy' | 'normal' | 'hard' | 'ai';
}

/** 玩家的最小身份信息（引擎只需要 id 与昵称） */
export interface PlayerMeta {
  id: string;
  nickname: string;
}

export type RoomStatus = 'waiting' | 'playing' | 'finished';

/** 客户端可见的房间状态快照 */
export interface RoomSnapshot {
  code: string;
  hostId: string;
  status: RoomStatus;
  config: GameConfig;
  players: RoomPlayer[];
  /** 服务端当前时间戳，客户端据此校正倒计时 */
  serverNow: number;
  /** 配置预览（牌库张数、每人手牌数等） */
  preview: DealPreview;
  /** 邀请链接相对路径 */
  invitePath: string;
}

/** 对局结果条目 */
export interface GameResultEntry {
  playerId: string;
  nickname: string;
  /** 结束时剩余手牌数（获胜者为 0） */
  remaining: number;
  rank: number;
  isWinner: boolean;
}

/** 对局最终结果 */
export interface GameResult {
  winnerId: string;
  winnerNickname: string;
  entries: GameResultEntry[];
  /** 本局结束原因 */
  reason: 'emptied-hand';
}

/* -------------------------------------------------------------------------- */
/*                                 游戏状态机                                  */
/* -------------------------------------------------------------------------- */

/**
 * 严格有限状态机。
 *
 * LOBBY           等待开始（房间等待界面）
 * DEALING         发牌中（瞬时状态，客户端用于播放发牌动画）
 * PLAYER_TURN     轮到某玩家出牌
 * CHALLENGE_WINDOW质疑窗口开启，等待其他玩家选择「揭牌 / 不揭牌」
 * REVEAL_RESULT   揭牌结果公示（短暂展示，随后自动进入下一回合）
 * TURN_TRANSITION 回合过渡（内部状态，用于播放动画）
 * GAME_OVER       对局结束
 */
export type GamePhase =
  | 'LOBBY'
  | 'DEALING'
  | 'PLAYER_TURN'
  | 'CHALLENGE_WINDOW'
  | 'REVEAL_RESULT'
  | 'TURN_TRANSITION'
  | 'GAME_OVER';

/** 服务器保存的玩家手牌（真实牌面，绝不外发） */
export interface PlayerHand {
  playerId: string;
  cards: Card[];
}

/** 最近一次出牌的完整记录 */
export interface ActivePlay {
  playerId: string;
  /** 打出的真实牌（服务端机密） */
  cards: Card[];
  /** 公开宣称的点数 */
  claimedRank: Rank;
  /** 公开宣称的张数 */
  claimedCount: number;
  /** 打出时间（服务端时间戳） */
  at: number;
}

/**
 * 一个「回合」的状态。
 *
 * 规则要点：**第一个出牌的玩家定下本回合的宣称点数**，
 * 之后所有跟牌者都只能宣称同一个点数，直到有人揭牌才结束本回合。
 * 揭牌结果决定下一回合由谁起手（并决定那一回合的宣称点数）：
 *  - 揭牌成功（出牌者说谎）→ 质疑者起手
 *  - 揭牌失败（出牌者没说谎）→ 被质疑的出牌者起手
 */
export interface RoundState {
  /** 本回合的宣称点数，全程唯一，由起手玩家在第一手出牌时确定 */
  claim: Rank;
  /** 本回合的起手玩家（第一个出牌的人） */
  starterId: string;
  /** 本回合已进行的出牌次数（用于展示与统计） */
  playCount: number;
  /** 回合序号，从 1 开始 */
  index: number;
  /** 本回合最后一个把牌打进牌堆的玩家（所有人都放弃时由他重新起手） */
  lastPlayerId?: string;
  /** 自最后一手出牌以来选择「不出」的玩家 */
  passedIds?: string[];
}

/** 质疑阶段信息 */
export interface ChallengeInfo {
  /** 还可以质疑的玩家 id（不含出牌者本人；放弃质疑者会被移出） */
  eligiblePlayerIds: string[];
  /** 本阶段截止时间（服务端时间戳） */
  deadline: number;
  /** 是否已被锁定（已有人成功质疑 / 已结算），锁定后所有后续质疑一律无效 */
  locked: boolean;
}

/** 揭牌结果 */
export interface PlayResolution {
  /** 被质疑的出牌者 */
  playerId: string;
  claimedRank: Rank;
  claimedCount: number;
  /** 公开的真实牌 */
  revealedCards: Card[];
  /** 出牌者是否说谎 */
  lied: boolean;
  /** 质疑者；无人质疑时为 null */
  challengerId: string | null;
  /** 收走牌堆的玩家；无人质疑时为 null */
  collectorId: string | null;
  /** 本次收走多少张 */
  collectedCount: number;
  /** 收走牌堆后，该玩家的手牌总数 */
  collectorHandSize: number;
  /** 出牌者是否已打完手牌 */
  playedOut: boolean;
  /** 本次揭牌结束时，该回合的序号 */
  roundIndex: number;
  /** 本回合的起手玩家 */
  roundStarterId: string;
  /**
   * 下一回合的起手玩家（由他决定下一回合的宣称点数）：
   * 揭牌成功 → 质疑者；揭牌失败 → 被质疑的出牌者。
   */
  nextRoundStarterId: string;
  at: number;
}

/** 严格状态机中的完整对局状态（仅存在于服务端） */
export interface GameState {
  phase: GamePhase;
  config: GameConfig;
  /** 玩家顺序（随机决定，游戏开始前生成） */
  order: string[];
  /** 各玩家昵称快照（用于结果展示，玩家改名不影响已结束的对局） */
  nicknames: Record<string, string>;
  /** 当前出牌者 */
  currentPlayerId: string | null;
  /** 本局第一个出牌的玩家（随机选出） */
  firstPlayerId?: string | null;
  /** 单次出牌时限（毫秒），缺省为 TURN_TIMEOUT_MS */
  turnTimeoutMs?: number;
  /** 每位玩家的真实手牌 */
  hands: Record<string, Card[]>;
  /** 桌面公共牌堆（背面朝上，真实内容保密） */
  pile: Card[];
  /** 当前回合（回合结束后为 null，直到下一回合的起手玩家落下第一手牌） */
  round: RoundState | null;
  /**
   * 已经结束的回合数。
   *
   * 单独保存的原因：`round` 在回合结束后会被清空，
   * 如果从 `round` 推导序号，新回合的序号会错误地重置为 1。
   * 于是新回合的序号 = lastCompletedRound + 1。
   */
  lastCompletedRound: number;
  /** 揭牌结果公示时长（毫秒），由部署配置决定，服务端据此安排定时器 */
  revealDurationMs: number;
  /** 最近一次出牌 */
  activePlay: ActivePlay | null;
  /** 质疑阶段信息 */
  challenge: ChallengeInfo | null;
  /** 本次质疑阶段中已放弃质疑的玩家 */
  challengeDeclinedIds: string[];
  /** 最近一次揭牌结果 */
  resolution: PlayResolution | null;
  /** 已打完手牌的玩家（不参与后续轮转） */
  finishedPlayerIds: string[];
  result: GameResult | null;
  /** 本局发牌时被移出游戏的牌数（仅作展示） */
  discardedCount: number;
  /** 进入真正弃牌堆（所有人都不出时牌堆被清走）、不再参与本局的张数 */
  burnedCount?: number;
  /** 阶段/回合截止时间（服务端时间戳），用于客户端倒计时 */
  deadline: number | null;
  /** 状态版本号，每次变更 +1，用于客户端丢弃过期消息 */
  version: number;
  /** 当前在线的玩家 id 集合（由连接层同步进来，游戏规则中不改变） */
  onlinePlayerIds: string[];
}

/* -------------------------------------------------------------------------- */
/*                                 客户端视图                                  */
/* -------------------------------------------------------------------------- */

export interface OtherPlayerView {
  id: string;
  nickname: string;
  cardCount: number;
  online: boolean;
  isCurrentPlayer: boolean;
  /** 是否已放弃本次质疑 */
  hasDeclinedChallenge: boolean;
  /** 是否是本局获胜者 */
  isWinner: boolean;
}

/** 发给某个客户端的游戏视图。其他玩家的真实手牌在此结构中不存在。 */
export interface GameView {
  phase: GamePhase;
  /** 真实顺时针座位与出牌顺序（首位不一定是庄家） */
  order: string[];
  /** 自己的玩家 id */
  youId: string;
  /** 自己的手牌（已排序） */
  yourHand: Card[];
  /** 本局起手（随机选出的第一个出牌者） */
  firstPlayerId: string | null;
  /** 自己是否可以行动 */
  canPlay: boolean;
  /** 质疑窗口中你是下家：可以抢先跟牌（跟牌后上一手就不能再被揭了） */
  isNextUp: boolean;
  canChallenge: boolean;
  canDecline: boolean;
  /** 现在可以选择「不出」（跟牌阶段才可以；起手不能不出） */
  canPass: boolean;
  /** 自最后一手出牌以来选择不出的玩家 */
  passedPlayerIds: string[];
  /** 本回合最后一个出牌（牌进了牌堆）的玩家 */
  roundLastPlayerId: string | null;
  /** 当前出牌者 */
  currentPlayerId: string | null;
  currentPlayerNickname: string | null;
  /** 公共牌堆累计张数 */
  pileCount: number;
  /** 最近一次公开声明 */
  lastClaim: { playerId: string; rank: Rank; count: number } | null;
  /**
   * 本回合必须宣称的点数。
   * 非 null 时，出牌者只能宣称这个点数（规则强制，客户端不能自行更改）。
   */
  roundClaim: Rank | null;
  /** 本回合的起手玩家；null 表示本回合还没人出牌，轮到自己时由自己决定宣称点数 */
  roundStarterId: string | null;
  /** 本回合序号 */
  roundIndex: number;
  /** 本回合已出牌次数 */
  roundPlayCount: number;
  /** 是否轮到自己 */
  isYourTurn: boolean;
  /** 质疑阶段剩余时间（毫秒），非质疑阶段为 0 */
  challengeRemainingMs: number;
  /** 回合剩余时间（毫秒），非本人回合为 0 */
  turnRemainingMs: number;
  /** 当前出牌者的剩余时间（毫秒，所有人可见，用于头像倒计时环） */
  currentTurnRemainingMs: number;
  /** 当前出牌者的总出牌时长（毫秒） */
  turnTimeoutMs: number;
  players: OtherPlayerView[];
  /** 被允许质疑的玩家 id 列表 */
  /** 质疑窗口中可以抢先跟牌的下家（公开信息） */
  nextUpPlayerId: string | null;
  eligiblePlayerIds: string[];
  /** 已放弃质疑的玩家 id 列表 */
  declinedPlayerIds: string[];
  /** 最近一次揭牌结果（公开信息） */
  resolution: PlayResolution | null;
  /** 发牌时被移出本局的牌数 */
  discardedCount: number;
  /** 已进入弃牌堆、不再参与本局的张数 */
  burnedCount: number;
  result: GameResult | null;
  version: number;
  serverNow: number;
}

/* -------------------------------------------------------------------------- */
/*                                错误码定义                                   */
/* -------------------------------------------------------------------------- */

export type GameErrorCode =
  | 'NOT_YOUR_TURN'
  | 'INVALID_PHASE'
  | 'CARD_NOT_IN_HAND'
  /** @deprecated 出牌张数上限已取消，保留该错误码仅为兼容旧客户端 */
  | 'INVALID_CARD_COUNT'
  | 'EMPTY_PLAY'
  | 'DUPLICATE_CARD'
  | 'INVALID_RANK'
  | 'CHALLENGE_WINDOW_CLOSED'
  | 'CANNOT_CHALLENGE_SELF'
  /** 跟牌时宣称的点数与本回合起手玩家定下的点数不一致 */
  | 'ROUND_CLAIM_MISMATCH'
  /** 起手时不能不出 / 现在不能选择不出 */
  | 'CANNOT_PASS'
  | 'CANNOT_CHALLENGE'
  | 'ALREADY_CHALLENGED'
  | 'ALREADY_DECLINED'
  | 'NOT_ENOUGH_PLAYERS'
  | 'TOO_MANY_PLAYERS'
  | 'INVALID_CONFIG'
  | 'GAME_ALREADY_RUNNING'
  | 'NOT_HOST'
  | 'NOT_READY'
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'ROOM_IN_PROGRESS'
  | 'NOT_IN_ROOM'
  | 'INVALID_SESSION'
  | 'RATE_LIMITED'
  | 'INVALID_NICKNAME'
  | 'INVALID_ROOM_CODE'
  | 'INTERNAL_ERROR';

export interface GameError {
  code: GameErrorCode;
  /** 简体中文提示，可直接展示给玩家 */
  message: string;
}

/* -------------------------------------------------------------------------- */
/*                                  玩家互动                                   */
/* -------------------------------------------------------------------------- */

/** 可以发送给其他玩家的互动道具（所有人可见） */
export const GIFT_KINDS = [
  'rose',
  'cappuccino',
  'egg',
  'tomato',
  'beer',
  'bomb',
  'slipper',
  'kiss',
  'thumb',
] as const;
export type GiftKind = (typeof GIFT_KINDS)[number];

export function isGiftKind(value: unknown): value is GiftKind {
  return typeof value === 'string' && (GIFT_KINDS as readonly string[]).includes(value);
}

/**
 * 快捷语（只允许发预设短语，不开放自由文本，无需内容审核）。
 * 客户端只上传下标，服务端校验后广播下标。
 */
/**
 * 对某位玩家说的吐槽短句（点他的头像发送，气泡里会带上「@昵称」）。
 * whale = true 的几句只在对象是「AI 大模型」玩家（鲸鱼娘）时出现。
 */
export const TAUNT_PHRASES: readonly { text: string; whale?: boolean }[] = [
  { text: '你这牌也敢出？' },
  { text: '演技不错，下次别演了' },
  { text: '就这？' },
  { text: '我盯上你了' },
  { text: '手气这么好，偷偷练过吧' },
  { text: '服了，你是真的厉害' },
  { text: '大肥鱼，你也有今天', whale: true },
  { text: '本鲸也会翻车？笑死', whale: true },
  { text: '鲸鱼娘太强了吧！', whale: true },
  { text: '大肥鱼饿了吗？给你白饭', whale: true },
];

/** 打字对鲸鱼娘说话的最大长度 */
export const TALK_MAX_LENGTH = 40;

export const QUICK_PHRASES = [
  '快点吧，我等得花儿都谢了',
  '你是真的敢出啊',
  '我信你个鬼！',
  '这把稳了 😎',
  '别骗我，我会哭的',
  '大家好，我是老实人',
  '手气不错嘛',
  '再来一局！',
] as const;
