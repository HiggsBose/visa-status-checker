// CEAC 页面自动化：通过人机验证、填表、提交、读取结果。
// 浏览器启动在 browser.js，拟人操作在 human.js。
import fs from 'node:fs';
import path from 'node:path';
import { humanPause, sleep } from './util.js';
import { humanClick, humanClickElement, humanType } from './human.js';
import { parseOutcome } from './parse.js';
import { runDshHeadless } from './dsh.js';

export const CEAC_URL = 'https://ceac.state.gov/CEACStatTracker/Status.aspx';
export const FORM_READY_SEL = '#Visa_Case_Number';
export const SUBMIT_SEL = '#ctl00_ContentPlaceHolder1_btnSubmit';

const hasElement = (page, sel) => page.evaluate((s) => !!document.querySelector(s), sel).catch(() => false);

async function detectChallenge(page) {
  return page.evaluate(() => {
    const text = document.body?.innerText || '';
    if (/verify you are human|checking your browser|正在验证|确认您是真人/i.test(text)) return true;
    return !!document.querySelector('iframe[src*="challenges.cloudflare.com"]');
  }).catch(() => false);
}

/** Cloudflare 直接封禁（403 拦截页）：人机验证也无法通过，只能等解封。 */
async function detectBlock(page) {
  return page.evaluate(() => {
    const text = document.body?.innerText || '';
    return /you have been blocked|unable to access/i.test(text);
  }).catch(() => false);
}

async function challengeCheckboxPoint(page) {
  const frame = page.locator('iframe[src*="challenges.cloudflare.com"]').first();
  const box = await frame.boundingBox().catch(() => null);
  if (box && box.width > 0) {
    // Turnstile 复选框通常位于组件左侧约 1/8 处、垂直居中
    return { x: box.x + Math.max(18, box.width * 0.12), y: box.y + box.height / 2 };
  }
  const fallback = await page.evaluate(() => {
    const nodes = [...document.querySelectorAll('*')].filter((el) => {
      const t = (el.textContent || '').trim();
      return /verify you are human/i.test(t) && el.children.length === 0;
    });
    const el = nodes[0];
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left + 18, y: r.top + r.height / 2 };
  }).catch(() => null);
  return fallback;
}

/** 可选：让 DSH 看截图给出复选框中心坐标（较慢，默认关闭）。 */
async function dshLocateCheckbox(page, cfg, log, outDir) {
  const shot = path.join(outDir, 'challenge-dsh-assist.png');
  await page.screenshot({ path: shot });
  const prompt = `这是一张网页截图：${shot}

如果图中存在 Cloudflare 的人机验证复选框（文案类似 "Verify you are human"），请输出 JSON：{"x": <复选框中心的像素x>, "y": <复选框中心的像素y>}
如果不存在，输出：{"x": null}
只输出 JSON，不要任何解释。`;
  const r = await runDshHeadless(prompt, { cfg, log });
  if (!r.ok) return null;
  const m = r.answer.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]);
    if (typeof j.x === 'number' && typeof j.y === 'number') return { x: j.x, y: j.y };
  } catch { /* 解析失败则放弃 */ }
  return null;
}

async function passHumanVerification(page, cfg, log, outDir) {
  const hv = cfg.humanVerification;
  const ready = () => hasElement(page, FORM_READY_SEL);
  if (await ready()) return;

  // 1) 等待真实浏览器自动通过 Cloudflare 挑战
  log.info('检测到站点安全校验，等待浏览器自动通过…');
  const deadline = Date.now() + hv.autoWaitMs;
  while (Date.now() < deadline) {
    if (await ready()) { log.info('已通过安全校验'); return; }
    if (await detectBlock(page)) {
      throw new Error('Cloudflare 封禁了当前 IP（403 拦截页），人机验证也无法通过，请等待一段时间后再试');
    }
    await sleep(900);
  }

  // 2) 拟人轨迹点击人机验证复选框
  const hadChallenge = await detectChallenge(page);
  if (hadChallenge) {
    for (let i = 0; i < hv.clickAttempts; i++) {
      if (await ready()) { log.info('已通过人机验证'); return; }
      const point = await challengeCheckboxPoint(page);
      if (point) {
        log.info(`第 ${i + 1} 次尝试点击人机验证复选框…`);
        await page.bringToFront().catch(() => {});
        await humanClick(page, point.x, point.y);
      } else {
        log.warn('未定位到人机验证复选框');
      }
      await sleep(5000);
    }
  }

  // 3) 可选：让 DSH 协助定位
  if (hv.dshAssist) {
    if (await ready()) return;
    log.info('尝试调用 DSH 定位人机验证复选框…');
    try {
      const point = await dshLocateCheckbox(page, cfg, log, outDir);
      if (point) {
        await humanClick(page, point.x, point.y);
        await sleep(6000);
      }
    } catch (e) {
      log.warn(`DSH 定位失败：${e.message}`);
    }
  }

  if (await ready()) return;

  // 4) 转人工：把窗口交给用户，像普通人一样手动完成
  if (hv.allowManual && !cfg.browser.headless) {
    log.info('自动通过失败：请在 Chrome 窗口中手动完成人机验证，完成后程序会自动继续…');
    await page.bringToFront().catch(() => {});
    await page.waitForSelector(FORM_READY_SEL, { state: 'attached', timeout: hv.manualWaitMs });
    log.info('检测到人工已完成人机验证，继续执行');
    return;
  }
  throw new Error('无法通过 Cloudflare 人机验证。请使用 headed 模式（browser.headless=false），或配置 captcha.dshAssist 后重试。');
}

/** 打开查询页并等待表单可用（含人机验证处理）。 */
export async function openStatusPage(page, cfg, log, outDir) {
  log.info(`打开 ${CEAC_URL}`);
  try {
    await page.goto(CEAC_URL, { waitUntil: 'domcontentloaded', timeout: cfg.browser.timeoutMs });
  } catch (e) {
    // Cloudflare 跳转过程中可能抛 ERR_ABORTED，继续等待表单出现即可
    log.debug(`首次导航中断：${e.message}`);
  }
  await passHumanVerification(page, cfg, log, outDir);
  await page.waitForSelector(FORM_READY_SEL, { state: 'attached', timeout: 30000 });
  await humanPause(600, 700);
  log.info(`页面已就绪：${page.url()}`);
}

/** 选择面签地点（NIV）。 */
async function selectLocation(page, location, log) {
  const options = await page.$$eval('#Location_Dropdown option', (els) =>
    els.map((o) => ({ value: o.value, text: (o.textContent || '').trim() })));
  const norm = (s) => String(s).toUpperCase().replace(/\s+/g, ' ');
  const want = norm(location);
  let opt = options.find((o) => norm(o.text) === want)
    || options.find((o) => norm(o.text).replace(/[,\s]/g, '') === want.replace(/[,\s]/g, ''));
  if (!opt) {
    const country = want.split(',')[0];
    const near = options.filter((o) => norm(o.text).includes(country)).map((o) => o.text).slice(0, 10);
    throw new Error(`未找到面签地点「${location}」。可用地点示例：${near.join(' | ') || '（无匹配）'}`);
  }
  await page.selectOption('#Location_Dropdown', opt.value);
  log.info(`面签地点：${opt.text}`);
  await humanPause(450, 550);
}

/** 填表：签证类型、地点、案号、护照号、姓氏。 */
export async function fillForm(page, cfg, log) {
  const visaType = String(cfg.visaType).toUpperCase();
  log.info(`签证类型：${visaType}`);
  await page.selectOption('#Visa_Application_Type', visaType);
  await humanPause(500, 600);

  if (visaType === 'NIV') {
    await page.waitForSelector('#Location_Dropdown', { state: 'attached', timeout: 30000 });
    await selectLocation(page, cfg.location, log);
  }
  await humanType(page, '#Visa_Case_Number', cfg.caseNumber);
  if (cfg.passportNumber) await humanType(page, '#Passport_Number', cfg.passportNumber);
  if (cfg.surname) await humanType(page, '#Surname', cfg.surname);
  await humanPause(300, 400);
}

const readBodyText = (page) => page.evaluate(() => document.body?.innerText || '').catch(() => '');

/** 点击提交并等待页面给出结果（结果页 / 验证码错误 / 查无记录 / 校验错误）。 */
export async function submitAndRead(page, cfg, log) {
  await humanPause(400, 500);
  await humanClickElement(page, SUBMIT_SEL);
  log.info('已提交查询，等待结果…');

  const deadline = Date.now() + 60000;
  let outcome = { type: 'pending', text: '' };
  while (Date.now() < deadline) {
    await sleep(700);
    const text = await readBodyText(page);
    // 页面正在加载时 body 可能很短，跳过，避免误判为 error
    if (!text || text.length < 200) continue;
    outcome = parseOutcome(text);
    if (outcome.type !== 'pending') break;
  }
  return outcome;
}

/** 补充从 DOM 表格中读取字段（文本解析失败时的兜底）。 */
export async function extractDomFields(page) {
  return page.evaluate(() => {
    const out = {};
    const pairs = [];
    for (const row of document.querySelectorAll('table tr')) {
      const cells = [...row.cells].map((c) => (c.innerText || '').trim());
      if (cells.length === 2) pairs.push(cells);
    }
    for (const [a, b] of pairs) {
      if (a && b && a.length < 40 && b.length < 200) out[a.replace(/:$/, '')] = b;
    }
    return out;
  }).catch(() => ({}));
}

/** 保存现场：截图 + HTML。 */
export async function saveArtifacts(page, outDir, cfg, tag) {
  if (cfg.output.screenshots) {
    await page.screenshot({ path: path.join(outDir, `${tag}.png`), fullPage: true }).catch(() => {});
  }
  if (cfg.output.saveHtml) {
    const html = await page.content().catch(() => '');
    if (html) fs.writeFileSync(path.join(outDir, `${tag}.html`), html, 'utf8');
  }
}
