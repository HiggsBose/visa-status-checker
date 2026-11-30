// 拟人化鼠标 / 键盘操作。
//
// 目标：让自动化点击的轨迹在统计上接近真人 ——
//   1. 走贝塞尔曲线而不是直线；
//   2. 速度用 minimum-jerk 曲线（起步加速、接近目标减速），且整体速度随机；
//   3. 每一步有亚像素抖动；
//   4. 长距离移动会轻微过冲，再回正（真人常见的 overshoot correction）；
//   5. 点击前有停顿 + 轻微微调，按下/抬起之间有随机按压时长。
import { rand, sleep } from './util.js';

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

/** minimum-jerk 插值：t=0/1 时速度与加速度均为 0，最接近人类手臂运动。 */
export function easeInOut(t) {
  const x = clamp(Number(t) || 0, 0, 1);
  return x * x * x * (10 - 15 * x + 6 * x * x);
}

function cubic(p0, p1, p2, p3, t) {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
}

/**
 * 生成一条拟人鼠标轨迹（纯函数，便于单元测试）。
 * @param {{from:{x:number,y:number}, to:{x:number,y:number}, rng?:()=>number, overshoot?:boolean}} params
 * @returns {{points:{x:number,y:number}[], durationMs:number, distance:number}}
 */
export function buildHumanPath({ from, to, rng = Math.random, overshoot = true } = {}) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distance = Math.hypot(dx, dy) || 1;

  // 垂直于连线的法向量，用于把路径压弯
  const nx = -dy / distance;
  const ny = dx / distance;
  const bend = (rng() * 2 - 1) * Math.min(distance * 0.12, 60);

  const c1 = { x: from.x + dx * 0.3 + nx * bend, y: from.y + dy * 0.3 + ny * bend };
  const c2 = { x: from.x + dx * 0.7 + nx * bend * 0.6, y: from.y + dy * 0.7 + ny * bend * 0.6 };

  // 长距离时允许 2~8px 的过冲，随后回正
  const doOvershoot = overshoot && distance > 120;
  const overshootPx = doOvershoot ? 2 + rng() * 6 : 0;
  const target = doOvershoot
    ? { x: to.x + (dx / distance) * overshootPx, y: to.y + (dy / distance) * overshootPx }
    : to;

  const steps = clamp(Math.round(distance / 12) + Math.round(18 + rng() * 16), 24, 80);
  const jitter = clamp(distance * 0.004, 0.2, 1.2);
  const points = [];

  for (let i = 1; i <= steps; i++) {
    const t = easeInOut(i / steps);
    const x = cubic(from.x, c1.x, c2.x, target.x, t);
    const y = cubic(from.y, c1.y, c2.y, target.y, t);
    points.push({ x: x + (rng() - 0.5) * jitter, y: y + (rng() - 0.5) * jitter });
  }

  if (doOvershoot) {
    const backSteps = 3 + Math.round(rng() * 3);
    for (let i = 1; i <= backSteps; i++) {
      const t = easeInOut(i / backSteps);
      points.push({ x: target.x + (to.x - target.x) * t, y: target.y + (to.y - target.y) * t });
    }
  }

  // 时长随距离增长，但有上限；再乘一个 0.8~1.25 的随机速度系数
  const durationMs = clamp(180 + distance * 0.55, 220, 1400) * (0.8 + rng() * 0.45);
  return { points, durationMs: Math.round(durationMs), distance };
}

/** 在当前页面走一条拟人轨迹移动到 (x, y)。 */
export async function humanMove(page, x, y) {
  const box = page.viewportSize?.() || { width: 1440, height: 900 };
  const from = { x: rand(40, Math.max(80, box.width - 40)), y: rand(40, Math.max(80, box.height - 40)) };
  const { points, durationMs } = buildHumanPath({ from, to: { x, y } });
  const perStep = durationMs / points.length;
  for (const p of points) {
    await page.mouse.move(p.x, p.y);
    // 步间间隔随机化，制造变速感
    await sleep(clamp(perStep * (0.55 + Math.random() * 0.9), 4, 60));
  }
  return { from, durationMs };
}

/** 拟人点击 (x, y)：移动到附近 → 停顿 → 微调 → 按下 → 随机按压时长 → 抬起。 */
export async function humanClick(page, x, y) {
  const approach = { x: x + rand(-3, 3), y: y + rand(-3, 3) };
  await humanMove(page, approach.x, approach.y);

  // 落点前的小幅微调
  const micro = rand(2, 4);
  for (let i = 0; i < micro; i++) {
    await page.mouse.move(approach.x + rand(-1.2, 1.2), approach.y + rand(-1.2, 1.2));
    await sleep(rand(18, 50));
  }

  await sleep(rand(120, 320));
  await page.mouse.down();
  await sleep(rand(45, 110));
  await page.mouse.up();

  // 点击后的轻微回移，避免"定格"在目标点
  await sleep(rand(70, 160));
  await page.mouse.move(x + rand(-4, 4), y + rand(-4, 4));
}

/** 拟人点击元素：在元素内部随机取一个点（避免每次都点正中心）。 */
export async function humanClickElement(page, selector) {
  const el = page.locator(selector);
  await el.scrollIntoViewIfNeeded().catch(() => {});
  const box = await el.boundingBox();
  if (!box || box.width <= 0 || box.height <= 0) {
    throw new Error(`元素不可见，无法点击：${selector}`);
  }
  const x = box.x + box.width * (0.35 + Math.random() * 0.3) + rand(-2, 2);
  const y = box.y + box.height * (0.35 + Math.random() * 0.3) + rand(-2, 2);
  await humanClick(page, x, y);
}

/** 拟人输入：点击 → 清空 → 逐字输入（带随机间隔与偶发快/慢节奏）。 */
export async function humanType(page, selector, value) {
  const el = page.locator(selector);
  await el.click();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
  await page.keyboard.press('Backspace');
  await sleep(rand(90, 160));

  const text = String(value);
  for (let i = 0; i < text.length; i++) {
    await page.keyboard.type(text[i]);
    const roll = Math.random();
    if (roll < 0.08) await sleep(rand(160, 260));       // 偶发停顿（思考）
    else if (roll < 0.14) await sleep(rand(35, 55));    // 偶发快速连打
    else await sleep(rand(55, 130));
  }
  await sleep(rand(110, 180));
}
