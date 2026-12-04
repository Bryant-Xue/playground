/**
 * 每款游戏向统一框架提供的东西：座位信息、桌面中央内容、底部操作区、状态条文字、设置项、玩法说明、结算展示。
 * 牌桌、座位、互动、页面布局都是统一的（与吹牛扑克同一套）。
 */
import type { ComponentType, ReactNode } from 'react';
import type { Pt, SeatInfo } from '../components/TableStage';
import type { TutorialStep } from '../components/Tutorial';

export type Config = Record<string, unknown>;
export type Setter = (patch: Config) => void;
export interface ConfigPanelProps {
  config: Config;
  set: Setter;
  disabled: boolean;
  players: number;
}

interface Option {
  label: string;
  value: unknown;
}

export function Seg({ label, value, options, onChange, disabled, hint }: { label: string; value: unknown; options: Option[]; onChange: (v: unknown) => void; disabled: boolean; hint?: string }) {
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between text-xs text-white/60">
        <span>{label}</span>
        {hint && <span className="text-white/40">{hint}</span>}
      </div>
      <div className="seg">
        {options.map((o) => (
          <button key={String(o.value)} aria-pressed={o.value === value} disabled={disabled} onClick={() => onChange(o.value)}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export interface ResultRow {
  id: string;
  detail: string;
}

export type NameOf = (id: string | null | undefined) => string;

export interface GameModule {
  /** 牌桌上的字（和吹牛扑克的 BLUFF 一样） */
  logo: string;
  /** 等待房间里牌桌中央的提示 */
  lobbyHint: string;
  /** 每个座位在对局中的状态 */
  seatInfo(view: unknown): Record<string, Partial<SeatInfo>>;
  seatExtra?: (view: unknown) => (seat: SeatInfo, pos: Pt, toward: (t: number) => Pt, size: { w: number; h: number }) => ReactNode;
  /** 包住牌桌和操作区的上下文（游泳31 用来共享选牌状态） */
  Provider?: ComponentType<{ children: ReactNode }>;
  Center: ComponentType;
  /** 中央内容的纵向位置（0 上 1 下） */
  centerY?: number;
  Dock: ComponentType;
  status(view: unknown, nameOf: NameOf): ReactNode;
  ConfigPanel: (p: ConfigPanelProps) => ReactNode;
  tutorial: TutorialStep[];
  configSummary(config: Config, players: number): string;
  results(view: unknown): { winnerId: string | null; rows: ResultRow[] };
  roundLabel(view: unknown): string;
}
