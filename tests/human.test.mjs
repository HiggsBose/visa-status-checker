import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHumanPath, easeInOut } from '../src/human.js';

/** 固定种子的伪随机数，保证测试可重复。 */
function seeded(seed = 1) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

test('easeInOut 端点正确且单调递增', () => {
  assert.equal(easeInOut(0), 0);
  assert.equal(easeInOut(1), 1);
  let prev = -1;
  for (let i = 0; i <= 30; i++) {
    const v = easeInOut(i / 30);
    assert.ok(v >= prev, `t=${i / 30} 时速度曲线应单调`);
    prev = v;
  }
});

test('长距离轨迹：起终点正确、步数/时长在合理范围', () => {
  const from = { x: 100, y: 120 };
  const to = { x: 900, y: 520 };
  const { points, durationMs, distance } = buildHumanPath({ from, to, rng: seeded(42) });

  assert.ok(distance > 500);
  assert.ok(points.length >= 24 && points.length <= 100, `步数异常：${points.length}`);
  assert.ok(durationMs >= 220 && durationMs <= 1600, `时长异常：${durationMs}`);

  // 起点接近 from，终点回到 to（允许 2px 的末段抖动）
  assert.ok(dist(points[0], from) < 12, '首个轨迹点应接近起点');
  assert.ok(dist(points.at(-1), to) < 2, '末个轨迹点应回到目标');

  // 不会飞到离目标更远的地方
  const maxDist = Math.max(...points.map((p) => dist(p, to)));
  assert.ok(maxDist <= distance * 1.15, '轨迹不应大幅偏离');
});

test('长距离轨迹包含过冲（存在点越过目标）', () => {
  const from = { x: 50, y: 50 };
  const to = { x: 800, y: 400 };
  const { points } = buildHumanPath({ from, to, rng: seeded(7) });

  const ux = (to.x - from.x) / dist(from, to);
  const uy = (to.y - from.y) / dist(from, to);
  // 沿 from→to 方向的投影：过冲意味着有投影大于目标距离
  const projections = points.map((p) => (p.x - from.x) * ux + (p.y - from.y) * uy);
  assert.ok(Math.max(...projections) > dist(from, to) + 1, '应出现越过目标的过冲');
});

test('短距离轨迹不做过冲，直接落在目标', () => {
  const from = { x: 10, y: 10 };
  const to = { x: 40, y: 20 };
  const { points } = buildHumanPath({ from, to, rng: seeded(11), overshoot: true });
  assert.ok(dist(points.at(-1), to) < 2);
});

test('轨迹点均为有限数值（无 NaN/Infinity）', () => {
  const { points } = buildHumanPath({ from: { x: 0, y: 0 }, to: { x: 300, y: 300 }, rng: seeded(3) });
  for (const p of points) {
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
  }
});

test('零距离输入不会崩溃', () => {
  const { points } = buildHumanPath({ from: { x: 10, y: 10 }, to: { x: 10, y: 10 }, rng: seeded(5) });
  assert.ok(points.length > 0);
});
