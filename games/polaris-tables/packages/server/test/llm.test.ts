import { describe, expect, it } from 'vitest';
import { buildPickPrompt, parsePick } from '../src/llm.js';

describe('AI 大模型玩家：解析与过滤', () => {
  it('只接受候选范围内的编号', () => {
    expect(parsePick('{"choice": 2}', 3)).toEqual({ index: 1, say: undefined });
    expect(parsePick('{"choice": 9}', 3)).toBeNull();
    expect(parsePick('胡言乱语', 3)).toBeNull();
  });
  it('透露手牌或预告自己操作的话不说', () => {
    expect(parsePick('{"choice":1,"say":"我手里有红心A"}', 2)?.say).toBeUndefined();
    expect(parsePick('{"choice":1,"say":"三张全换，留着也是等死"}', 2)?.say).toBeUndefined();
    expect(parsePick('{"choice":1,"say":"就这？你们慢慢游"}', 2)?.say).toBe('就这？你们慢慢游');
  });
  it('提示词里带候选和计算器结果，不含别人的手牌字段', () => {
    const p = buildPickPrompt({
      rules: '规则',
      situation: '你的手牌：♥A ♥K ♠7',
      history: ['甲 过'],
      candidates: [
        { action: { type: 'pass' }, label: '过', metric: '本轮丢命概率约 20%' },
        { action: { type: 'knock' }, label: '敲门', metric: '本轮丢命概率约 35%' },
      ],
      recentLines: [],
    });
    expect(p.user).toContain('1) 过（本轮丢命概率约 20%）');
    expect(p.user).toContain('{"choice": 编号');
  });
});
