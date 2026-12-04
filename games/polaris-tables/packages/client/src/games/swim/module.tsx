/** swim：接入统一框架的全部内容（构建时由 @game 别名指向当前游戏的这个文件，别的游戏不会被打进包里） */
import { autoLives, scoreLabel, type SwimView } from '@pt/shared';
import { SwimCenter, SwimDock, SwimProvider, swimSeatInfo, swimStatus } from './SwimTable';
import { SWIM_TUTORIAL } from './tutorial';
import { Seg, type ConfigPanelProps, type GameModule } from '../types';

function SwimConfigPanel({ config, set, disabled, players }: ConfigPanelProps) {
  return (
    <div className="space-y-3">
      <Seg
        label="每人的命"
        hint={config.lives === 0 ? `按人数自动：${autoLives(Math.max(2, players))} 条` : undefined}
        value={config.lives}
        disabled={disabled}
        onChange={(v) => set({ lives: v })}
        options={[
          { label: '自动', value: 0 },
          { label: '1', value: 1 },
          { label: '2', value: 2 },
          { label: '3', value: 3 },
          { label: '4', value: 4 },
        ]}
      />
      <Seg
        label="每手思考时间"
        value={config.turnSeconds}
        disabled={disabled}
        onChange={(v) => set({ turnSeconds: v })}
        options={[15, 20, 30, 45, 60].map((s) => ({ label: `${s}s`, value: s }))}
      />
      <div className="grid grid-cols-2 gap-2">
        <Seg label="三张 A = 火" value={config.fire} disabled={disabled} onChange={(v) => set({ fire: v })} options={[{ label: '开', value: true }, { label: '关', value: false }]} />
        <Seg label="敲门垫底多扣一命" value={config.knockPenalty} disabled={disabled} onChange={(v) => set({ knockPenalty: v })} options={[{ label: '开', value: true }, { label: '关', value: false }]} />
      </div>
    </div>
  );
}

export const MODULE: GameModule = {
  logo: 'SCHWIMMEN',
  lobbyHint: '按入座顺序顺时针行动 · 庄家每轮轮换',
  seatInfo: swimSeatInfo,
  Provider: SwimProvider,
  Center: SwimCenter,
  Dock: SwimDock,
  status: swimStatus,
  ConfigPanel: SwimConfigPanel,
  tutorial: SWIM_TUTORIAL,
  configSummary: (c, n) =>
    `${c.lives === 0 ? autoLives(Math.max(2, n)) : c.lives} 条命 · ${c.turnSeconds}s/手${c.fire ? ' · 火' : ''}${c.knockPenalty ? ' · 敲门惩罚' : ''}`,
  results: (raw) => {
    const v = raw as SwimView;
    const sd = v.lastShowdown;
    return {
      winnerId: v.winnerId,
      rows: v.standings.map((id) => {
        const seat = v.seats.find((s) => s.id === id);
        const last = sd?.scores[id];
        return { id, detail: seat?.left ? '中途离开' : id === v.winnerId ? `坚持了 ${v.round} 轮` : last !== undefined ? `最后一手 ${scoreLabel(last)} 分` : '出局' };
      }),
    };
  },
  roundLabel: (raw) => `第 ${(raw as SwimView).round} 轮`,
};
