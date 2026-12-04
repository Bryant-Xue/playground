/**
 * 三维骰子的几何（纯函数，不碰 DOM）：每个面贴在立方体的哪一侧、让某个点数朝上要怎么转、
 * 以及给定旋转后「哪一面朝上」。Dice3D 用这里的常量渲染，单元测试用同一份常量验证，
 * 这样「停稳后朝上的点数 = 服务端点数」不会被悄悄改坏。
 *
 * 坐标系与 CSS 一致：x 向右、y 向下、z 朝向观众；所以「朝上」= 法线指向 -y。
 */

/** 镜头俯视角（.die3d-tilt 的 rotateX / rotateY，index.css 里要保持一致） */
export const TILT: [number, number] = [-52, -30];

/** 每个面贴到立方体上的旋转 [rotateX, rotateY]（之后再 translateZ(半边长)）：正面 1、背面 6、右 3、左 4、上 2、下 5，相对面之和为 7 */
export const FACE_PLACEMENT: Record<number, [number, number]> = {
  1: [0, 0],
  6: [0, 180],
  3: [0, 90],
  4: [0, -90],
  2: [90, 0],
  5: [-90, 0],
};

/**
 * 让某一面「朝上」需要的立方体旋转 [rotateX, rotateY]。
 * 像真骰子一样，掷出的点数是朝上那一面；镜头从斜上方看，朝上的面最大最清楚。
 * 推导：先把该面转到正面（[0,0] [0,180] [0,-90] [0,90] [-90,0] [90,0]），再绕 X 轴转 90° 把正面转到顶上。
 */
export const FACE_ROT: Record<number, [number, number]> = {
  1: [90, 0],
  6: [90, 180],
  3: [90, -90],
  4: [90, 90],
  2: [0, 0],
  5: [180, 0],
};

type Vec = [number, number, number];
const rad = (deg: number) => (deg * Math.PI) / 180;

/** CSS rotateX(deg) 作用在向量上 */
function rotX([x, y, z]: Vec, deg: number): Vec {
  const c = Math.cos(rad(deg));
  const s = Math.sin(rad(deg));
  return [x, y * c - z * s, y * s + z * c];
}

/** CSS rotateY(deg) 作用在向量上 */
function rotY([x, y, z]: Vec, deg: number): Vec {
  const c = Math.cos(rad(deg));
  const s = Math.sin(rad(deg));
  return [x * c + z * s, y, -x * s + z * c];
}

/** CSS `rotateX(rx) rotateY(ry)`：写在右边的先作用 */
function rotXY(v: Vec, [rx, ry]: [number, number]): Vec {
  return rotX(rotY(v, ry), rx);
}

/** 立方体按 `rotateX(rx) rotateY(ry)` 旋转后，某一面的朝外法线（桌面坐标，未加镜头俯视） */
export function faceNormal(face: number, rot: [number, number]): Vec {
  return rotXY(rotXY([0, 0, 1], FACE_PLACEMENT[face]!), rot);
}

/** 立方体按 `rotateX(rx) rotateY(ry)` 旋转后，朝上的是哪一面 */
export function upFace(rot: [number, number]): number {
  let best = 0;
  let bestY = Infinity;
  for (const face of [1, 2, 3, 4, 5, 6]) {
    const y = faceNormal(face, rot)[1];
    if (y < bestY) {
      bestY = y;
      best = face;
    }
  }
  return best;
}

/** 加上镜头俯视后，某一面有多「正对观众」（法线的 z 分量，>0 才看得见，越大越正） */
export function facing(face: number, rot: [number, number], tilt: [number, number] = TILT): number {
  return rotXY(faceNormal(face, rot), tilt)[2];
}
