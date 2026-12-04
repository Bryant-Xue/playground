/** uno：接入 Polaris 统一牌桌框架的全部内容 */
import type { UnoView } from '@pt/shared';
import { UnoCenter, UnoDock, UnoProvider, unoSeatInfo, unoStatus } from './UnoTable';
import { UNO_TUTORIAL } from './tutorial';
import { Seg, type ConfigPanelProps, type GameModule } from '../types';

function UnoConfigPanel({ config, set, disabled }: ConfigPanelProps) {
  return (
    <div className="space-y-3">
      <Seg
        label="每人初始手牌"
        value={config.handSize}
        disabled={disabled}
        onChange={(v) => set({ handSize: v })}
        options={[5, 7, 9].map((n) => ({ label: `${n} 张`, value: n }))}
      />
      <Seg
        label="每手思考时间"
        value={config.turnSeconds}
        disabled={disabled}
        onChange={(v) => set({ turnSeconds: v })}
        options={[15, 20, 30, 45, 60].map((s) => ({ label: `${s}s`, value: s }))}
      />
      <Seg
        label="+2 / +4 叠加罚抽"
        hint="开启后可用同级或更强罚牌接力"
        value={config.stackDraw}
        disabled={disabled}
        onChange={(v) => set({ stackDraw: v })}
        options={[
          { label: '开启', value: true },
          { label: '关闭', value: false },
        ]}
      />
    </div>
  );
}

export const MODULE: GameModule = {
  logo: 'UNO',
  lobbyHint: '2–8 人经典 UNO · 贴合牌桌节奏与互动',
  seatInfo: unoSeatInfo,
  Provider: UnoProvider,
  Center: UnoCenter,
  Dock: UnoDock,
  status: unoStatus,
  ConfigPanel: UnoConfigPanel,
  tutorial: UNO_TUTORIAL,
  configSummary: (c) => `${c.handSize} 张起手 · ${c.turnSeconds}s/手 · ${c.stackDraw ? '+2/+4 叠加' : '不叠加'}`,
  results: (raw) => {
    const v = raw as UnoView;
    return {
      winnerId: v.winnerId,
      rows: v.standings.map((id) => {
        const seat = v.seats.find((s) => s.id === id);
        if (seat?.left) return { id, detail: '中途离开' };
        if (id === v.winnerId) return { id, detail: `共 ${v.turnCount} 手出完获胜` };
        const pts = seat?.points;
        return {
          id,
          detail: `剩 ${seat?.handCount ?? 0} 张${pts != null ? `（${pts} 分）` : ''}`,
        };
      }),
    };
  },
  roundLabel: (raw) => `第 ${(raw as UnoView).turnCount} 手`,
};
