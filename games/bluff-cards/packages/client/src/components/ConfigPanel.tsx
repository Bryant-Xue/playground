/**
 * 游戏配置面板（房主可用）。
 *
 * 所有可选项都直接对应服务端的 `GameConfig`，并且把 `previewDeal` 的结果
 * 实时展示出来（牌库总张数 / 每人手牌数 / 未参与发牌的剩余牌数 / 是否合法），
 * 让房主在开局前就能发现「牌不够分」这类问题。
 */

import React, { useMemo } from 'react';
import {
  CHALLENGE_SECONDS_CHOICES,
  CONFIG_LIMITS,
  RANKS,
  previewDeal,
  type DealMode,
  type GameConfig,
  type Rank,
} from '@bluff-cards/shared';

export interface ConfigPanelProps {
  config: GameConfig;
  playerCount: number;
  disabled?: boolean;
  onChange: (patch: Partial<GameConfig>) => void;
}

export function ConfigPanel({
  config,
  playerCount,
  disabled = false,
  onChange,
}: ConfigPanelProps): React.ReactElement {
  const preview = useMemo(() => previewDeal(config, playerCount), [config, playerCount]);

  const toggleRank = (rank: Rank) => {
    const enabled = config.enabledRanks.includes(rank);
    const next = enabled
      ? config.enabledRanks.filter((item) => item !== rank)
      : RANKS.filter((item) => item === rank || config.enabledRanks.includes(item));
    onChange({ enabledRanks: next });
  };

  return (
    <div className="space-y-5">
      {/* -------------------------- 发牌预览 -------------------------- */}
      <div
        className={`rounded-xl border p-3 ${
          preview.valid
            ? 'border-emerald-400/25 bg-emerald-500/[0.08]'
            : 'border-red-400/35 bg-red-500/[0.1]'
        }`}
      >
        <div className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
          <Stat label="牌库总牌数" value={`${preview.deckSize} 张`} />
          <Stat label="玩家人数" value={`${preview.playerCount} 人`} />
          <Stat label="每人手牌" value={`${preview.handSize} 张`} />
          <Stat
            label="未参与发牌"
            value={`${preview.leftover} 张`}
            hint={preview.leftover > 0 ? '多余牌移出本局' : undefined}
          />
        </div>
        {preview.errors.length > 0 && (
          <ul className="mt-3 space-y-1 text-xs text-red-200">
            {preview.errors.map((error) => (
              <li key={error}>⚠ {error}</li>
            ))}
          </ul>
        )}
        {preview.valid && preview.warnings.length > 0 && (
          <ul className="mt-3 space-y-1 text-xs text-amber-200">
            {preview.warnings.map((warning) => (
              <li key={warning}>ℹ {warning}</li>
            ))}
          </ul>
        )}
        {preview.valid && preview.errors.length === 0 && (
          <p className="mt-3 text-xs text-emerald-200/80">✓ 当前配置合法，可以开始游戏</p>
        )}
      </div>

      {/* -------------------------- 牌副数 -------------------------- */}
      <Field label="扑克牌副数" hint={`${CONFIG_LIMITS.minDecks}~${CONFIG_LIMITS.maxDecks} 副标准扑克牌`}>
        <div className="flex flex-wrap gap-2">
          {Array.from({ length: CONFIG_LIMITS.maxDecks }, (_, index) => index + 1).map((count) => (
            <button
              key={count}
              type="button"
              disabled={disabled}
              onClick={() => onChange({ deckCount: count })}
              className={`h-10 w-10 rounded-lg border text-sm font-semibold transition ${
                config.deckCount === count
                  ? 'border-gold-400 bg-gold-400 text-ink-900'
                  : 'border-white/15 bg-white/[0.06] text-white/80 hover:bg-white/[0.12]'
              } disabled:opacity-50`}
            >
              {count}
            </button>
          ))}
        </div>
      </Field>

      {/* -------------------------- 点数 -------------------------- */}
      <Field
        label="启用的点数"
        hint={`已选 ${config.enabledRanks.length} / ${RANKS.length} 个（至少 1 个）`}
      >
        <div className="flex flex-wrap gap-2">
          {RANKS.map((rank) => {
            const active = config.enabledRanks.includes(rank);
            return (
              <button
                key={rank}
                type="button"
                disabled={disabled}
                aria-pressed={active}
                onClick={() => toggleRank(rank)}
                className={`h-10 min-w-[2.75rem] rounded-lg border px-3 text-sm font-semibold transition ${
                  active
                    ? 'border-gold-400/80 bg-gold-400/20 text-gold-400'
                    : 'border-white/12 bg-white/[0.04] text-white/45 hover:bg-white/[0.1]'
                } disabled:opacity-50`}
              >
                {rank}
              </button>
            );
          })}
        </div>
        <div className="mt-2 flex gap-2">
          <button
            type="button"
            disabled={disabled}
            className="text-xs text-gold-400/90 hover:underline"
            onClick={() => onChange({ enabledRanks: [...RANKS] })}
          >
            全选
          </button>
          <button
            type="button"
            disabled={disabled}
            className="text-xs text-white/50 hover:underline"
            onClick={() => onChange({ enabledRanks: ['A', '2', '3', '4', '5'] })}
          >
            只保留 A~5
          </button>
        </div>
      </Field>

      {/* -------------------------- 大小王 -------------------------- */}
      <Field label="万能牌（大小王）" hint="大小王可声明为任意普通点数，判定时永远为真">
        <div className="flex flex-wrap gap-3">
          <Switch
            label="启用小王"
            checked={config.enableSmallJoker}
            disabled={disabled}
            onChange={(value) => onChange({ enableSmallJoker: value })}
          />
          <Switch
            label="启用大王"
            checked={config.enableBigJoker}
            disabled={disabled}
            onChange={(value) => onChange({ enableBigJoker: value })}
          />
        </div>
      </Field>

      {/* -------------------------- 发牌模式 -------------------------- */}
      <Field label="发牌模式">
        <div className="grid gap-2 sm:grid-cols-2">
          <RadioCard
            title="等量随机发牌"
            description="洗牌后平均分配，每人张数相同，多余牌移出本局"
            selected={config.dealMode === 'equal-random'}
            disabled={disabled}
            onClick={() => onChange({ dealMode: 'equal-random' as DealMode })}
          />
          <RadioCard
            title="完全相同的手牌"
            description="所有玩家拿到完全一致的牌面与张数"
            selected={config.dealMode === 'identical'}
            disabled={disabled}
            onClick={() => onChange({ dealMode: 'identical' as DealMode })}
          />
        </div>
      </Field>

      {/* -------------------------- 出牌张数（不限） -------------------------- */}
      <Field label="单次出牌张数" hint="本局不限制张数，一次可以打出任意多张">
        <p className="rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-[11px] leading-relaxed text-white/55">
          每次出牌可以选择手牌中的<b className="text-white/80">任意张数</b>（至少 1 张），
          也可以一次把整手牌全部打出。
          <br />
          多张牌必须声明为<b className="text-white/80">同一个点数</b>：只要其中有一张既不是该点数、
          也不是万能牌，整次声明就判定为说谎。
          <br />
          打完全部手牌后<b className="text-white/80">不会立刻获胜</b>，必须等质疑阶段结束、
          没有人揭牌（或揭牌后证实没说谎）才算赢。
        </p>
      </Field>

      {/* -------------------------- 质疑时间 -------------------------- */}
      <Field label="质疑时间" hint="出牌后其他玩家可以质疑的时长">
        <div className="flex flex-wrap gap-2">
          {CHALLENGE_SECONDS_CHOICES.map((seconds) => (
            <button
              key={seconds}
              type="button"
              disabled={disabled}
              onClick={() => onChange({ challengeSeconds: seconds })}
              className={`h-10 flex-1 rounded-lg border text-sm font-semibold transition ${
                config.challengeSeconds === seconds
                  ? 'border-gold-400 bg-gold-400 text-ink-900'
                  : 'border-white/15 bg-white/[0.06] text-white/80 hover:bg-white/[0.12]'
              } disabled:opacity-50`}
            >
              {seconds} 秒
            </button>
          ))}
        </div>
      </Field>
    </div>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-1">
        <h3 className="text-sm font-semibold text-white">{label}</h3>
        {hint && <span className="text-[11px] text-white/45">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

function Stat({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}): React.ReactElement {
  return (
    <div>
      <div className="text-[11px] text-white/55">{label}</div>
      <div className="text-base font-bold text-white">{value}</div>
      {hint && <div className="text-[10px] text-white/40">{hint}</div>}
    </div>
  );
}

function Switch({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}): React.ReactElement {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-sm transition ${
        checked
          ? 'border-gold-400/70 bg-gold-400/15 text-gold-400'
          : 'border-white/12 bg-white/[0.04] text-white/50'
      } disabled:opacity-50`}
    >
      <span
        className={`relative h-5 w-9 rounded-full transition ${
          checked ? 'bg-gold-400' : 'bg-white/20'
        }`}
      >
        <span
          className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${
            checked ? 'left-4.5' : 'left-0.5'
          }`}
          style={{ left: checked ? 18 : 2 }}
        />
      </span>
      {label}
    </button>
  );
}

function RadioCard({
  title,
  description,
  selected,
  disabled,
  onClick,
}: {
  title: string;
  description: string;
  selected: boolean;
  disabled?: boolean;
  onClick: () => void;
}): React.ReactElement {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-pressed={selected}
      className={`rounded-xl border p-3 text-left transition ${
        selected
          ? 'border-gold-400/80 bg-gold-400/12'
          : 'border-white/12 bg-white/[0.04] hover:bg-white/[0.08]'
      } disabled:opacity-50`}
    >
      <div className="flex items-center gap-2">
        <span
          className={`flex h-4 w-4 items-center justify-center rounded-full border ${
            selected ? 'border-gold-400' : 'border-white/30'
          }`}
        >
          {selected && <span className="h-2 w-2 rounded-full bg-gold-400" />}
        </span>
        <span className="text-sm font-semibold text-white">{title}</span>
      </div>
      <p className="mt-1 pl-6 text-[11px] leading-relaxed text-white/50">{description}</p>
    </button>
  );
}
