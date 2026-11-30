// 验证码相关的浏览器操作：抓图、刷新、填字，以及把模型回答规整成验证码。
import fs from 'node:fs';
import { humanPause, rand, sleep } from './util.js';

export const CAPTCHA_IMG_SEL = '#c_status_ctl00_contentplaceholder1_defaultcaptcha_CaptchaImage';
export const CAPTCHA_DIV_SEL = '#c_status_ctl00_contentplaceholder1_defaultcaptcha_CaptchaDiv';
export const CAPTCHA_INPUT_SEL = '#Captcha';
export const CAPTCHA_RELOAD_SEL = '#c_status_ctl00_contentplaceholder1_defaultcaptcha_ReloadLink';

/** 等待验证码图片加载完成（BotDetect 的 img 可能处于 CSS 隐藏状态，但已加载）。 */
async function waitForCaptchaLoaded(page, timeoutMs = 20000) {
  await page.waitForFunction((sel) => {
    const img = document.querySelector(sel);
    return !!img && img.complete && img.naturalWidth > 0;
  }, CAPTCHA_IMG_SEL, { timeout: timeoutMs });
}

/**
 * 抓取验证码图片到 filePath。
 * 优先用 canvas 从已加载的 img 取原图（302x77 原始分辨率），
 * 失败则退化为元素截图。
 */
export async function captureCaptcha(page, filePath) {
  await waitForCaptchaLoaded(page);
  const dataUrl = await page.evaluate((sel) => {
    const img = document.querySelector(sel);
    if (!img || !img.complete || !img.naturalWidth) return null;
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    try { return canvas.toDataURL('image/png'); } catch { return null; }
  }, CAPTCHA_IMG_SEL);

  if (dataUrl && dataUrl.startsWith('data:image/')) {
    fs.writeFileSync(filePath, Buffer.from(dataUrl.split(',')[1], 'base64'));
  } else {
    // 退化方案：直接截图元素（视觉上可见的部分）
    await page.locator(CAPTCHA_IMG_SEL).screenshot({ path: filePath });
  }
  const size = fs.statSync(filePath).size;
  if (size < 800) throw new Error(`验证码图片抓取异常（仅 ${size} 字节）`);
  return filePath;
}

/** 点击刷新验证码，并等待图片换成新的一张。 */
export async function reloadCaptcha(page) {
  const before = await page.getAttribute(CAPTCHA_IMG_SEL, 'src').catch(() => null);
  try {
    await page.click(CAPTCHA_RELOAD_SEL);
  } catch {
    // 有些页面版本没有刷新链接，直接等一轮即可
  }
  await page.waitForFunction(([sel, prev]) => {
    const img = document.querySelector(sel);
    return !!img && img.complete && img.naturalWidth > 0 && img.getAttribute('src') !== prev;
  }, [CAPTCHA_IMG_SEL, before], { timeout: 15000 }).catch(() => {});
  await humanPause(350, 450);
}

/** 拟人化输入验证码（逐字符输入，带随机间隔）。 */
export async function fillCaptcha(page, code) {
  const input = page.locator(CAPTCHA_INPUT_SEL);
  await input.click();
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Backspace');
  await humanPause(120, 150);
  for (const ch of String(code)) {
    await page.keyboard.type(ch);
    await sleep(rand(55, 130));
  }
  await humanPause(150, 220);
}

const COMMON_WORDS = new Set(['CODE', 'THE', 'THIS', 'THAT', 'HERE', 'TEXT', 'CAPTCHA', 'IMAGE', 'ANSWER', 'CHAR', 'CHARS', 'LETTER', 'LETTERS', 'DIGIT', 'DIGITS', 'ONLY', 'OUTPUT', 'IS']);

/**
 * 从模型回答中提取验证码候选：
 *  - 优先取"含数字或全大写"的 4-8 位 token
 *  - 排除常见英文单词，尽量取靠后的 token
 */
export function extractCodeCandidate(text, { minLength = 4, maxLength = 8 } = {}) {
  const cleaned = String(text ?? '').replace(/[^A-Za-z0-9]+/g, ' ');
  const tokens = cleaned.match(/[A-Za-z0-9]+/g) || [];
  const inRange = tokens.filter((t) => t.length >= minLength && t.length <= maxLength);
  const good = inRange.filter((t) => /[0-9]/.test(t) || t === t.toUpperCase());
  const notWord = (list) => list.filter((t) => !COMMON_WORDS.has(t.toUpperCase()));
  const pick = (list) => (list.length ? list[list.length - 1] : null);
  // 只有当所有候选都是常见英文单词时，才认为模型没有给出验证码
  return pick(notWord(good)) || pick(notWord(inRange)) || null;
}
