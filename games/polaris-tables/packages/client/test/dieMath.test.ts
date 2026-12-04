import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FACE_PLACEMENT, FACE_ROT, TILT, faceNormal, facing, upFace } from '../src/games/pig/dieMath';

const FACES = [1, 2, 3, 4, 5, 6];

describe('三维骰子几何', () => {
  it('立方体不旋转时：正面 1、上面 2、右面 3，相对面之和为 7', () => {
    const n = (f: number) => faceNormal(f, [0, 0]).map((x) => Math.round(x));
    expect(n(1)).toEqual([0, 0, 1]);
    expect(n(6)).toEqual([0, 0, -1]);
    expect(n(3)).toEqual([1, 0, 0]);
    expect(n(4)).toEqual([-1, 0, 0]);
    expect(n(2)).toEqual([0, -1, 0]);
    expect(n(5)).toEqual([0, 1, 0]);
    for (const f of FACES) {
      const a = faceNormal(f, [0, 0]);
      const b = faceNormal(7 - f, [0, 0]);
      expect(a.map((x, i) => Math.round(x + b[i]!))).toEqual([0, 0, 0]);
    }
  });

  it('FACE_ROT：每个点数停稳后正好朝上（法线竖直向上，不是歪着）', () => {
    for (const value of FACES) {
      expect(upFace(FACE_ROT[value]!), `点数 ${value}`).toBe(value);
      const [x, y, z] = faceNormal(value, FACE_ROT[value]!);
      expect(y).toBeCloseTo(-1, 9);
      expect(x).toBeCloseTo(0, 9);
      expect(z).toBeCloseTo(0, 9);
    }
  });

  it('多转整数圈（掷骰动画的起始帧）不改变最终朝上的面', () => {
    for (const value of FACES) {
      const [rx, ry] = FACE_ROT[value]!;
      expect(upFace([rx + 720, ry - 360])).toBe(value);
    }
  });

  it('镜头俯视下：朝上的那一面看得见，而且是六个面里最正对观众的', () => {
    for (const value of FACES) {
      const rot = FACE_ROT[value]!;
      const mine = facing(value, rot);
      expect(mine).toBeGreaterThan(0.7);
      for (const other of FACES) if (other !== value) expect(facing(other, rot)).toBeLessThan(mine);
      // 底面（7 - value）一定看不见
      expect(facing(7 - value, rot)).toBeLessThan(0);
    }
  });

  it('六个面各占立方体的一侧，互不重叠', () => {
    const seen = new Set(FACES.map((f) => faceNormal(f, [0, 0]).map((x) => Math.round(x)).join(',')));
    expect(seen.size).toBe(6);
    expect(Object.keys(FACE_PLACEMENT)).toHaveLength(6);
  });

  it('index.css 里的俯视角与 TILT 常量一致', () => {
    const css = readFileSync(fileURLToPath(new URL('../src/index.css', import.meta.url)), 'utf8');
    const m = css.match(/\.die3d-tilt\s*\{[^}]*rotateX\((-?\d+(?:\.\d+)?)deg\)\s*rotateY\((-?\d+(?:\.\d+)?)deg\)/);
    expect(m, '.die3d-tilt 的 transform').not.toBeNull();
    expect([Number(m![1]), Number(m![2])]).toEqual(TILT);
  });
});
