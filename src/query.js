// 单次查询的完整流程（一次性查询与定时监控共用）。
import fs from 'node:fs';
import path from 'node:path';
import {
  ensureDir, timestampForDir, Logger, teeLogger, maskCaseNumber, sleep, rand,
} from './util.js';
import { launchBrowser, closeBrowser } from './browser.js';
import { openStatusPage, fillForm, submitAndRead, saveArtifacts, extractDomFields } from './ceac.js';
import { captureCaptcha, reloadCaptcha, fillCaptcha } from './captcha.js';
import { createCaptchaSolver } from './solvers.js';

/**
 * 清理超过保留天数的运行目录，避免长期监控把磁盘写满。
 */
export function cleanupOldRuns(outDir, retentionDays) {
  const days = Number(retentionDays);
  if (!days || days <= 0) return;
  const cutoff = Date.now() - days * 24 * 3600 * 1000;
  try {
    for (const name of fs.readdirSync(outDir)) {
      const m = /^run-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/.exec(name);
      if (!m) continue;
      const [, y, mo, d, h, mi, s] = m;
      const dirTime = new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}`).getTime();
      if (Number.isFinite(dirTime) && dirTime < cutoff) {
        fs.rmSync(path.join(outDir, name), { recursive: true, force: true });
      }
    }
  } catch { /* 清理失败不影响查询 */ }
}

/**
 * 执行一次完整查询。
 * @returns {Promise<{outcome:object, runDir:string, fields:object, attempts:number}>}
 */
export async function runQuery(cfg, { log, dryRun = false } = {}) {
  cleanupOldRuns(cfg.output.dir, cfg.output.retentionDays);
  const runDir = ensureDir(path.join(cfg.output.dir, `run-${timestampForDir()}`));
  // 每次运行固定写一份 run.log；外部 logger（如监控的 monitor.log）同时接收
  const runLog = new Logger(path.join(runDir, 'run.log'), { console: false });
  const L = log ? teeLogger(log, runLog) : runLog;

  const solver = createCaptchaSolver(cfg, L);
  const handle = await launchBrowser(cfg, L);
  const { page } = handle;

  try {
    await openStatusPage(page, cfg, L, runDir);
    await fillForm(page, cfg, L);
    if (cfg.output.screenshots) {
      await page.screenshot({ path: path.join(runDir, '01-form-filled.png'), fullPage: true }).catch(() => {});
    }
    L.info('表单已填写完成');

    if (dryRun) {
      L.info('dry-run：不提交查询，直接结束');
      return { outcome: { type: 'dry-run', text: '' }, runDir, fields: {}, attempts: 0 };
    }

    let outcome = { type: 'pending', text: '' };
    let attempts = 0;
    for (let attempt = 1; attempt <= cfg.captcha.maxAttempts; attempt++) {
      attempts = attempt;
      const imgPath = path.join(runDir, `captcha-${attempt}.png`);
      await captureCaptcha(page, imgPath);
      const { code, solver: used } = await solver.solve(imgPath, { attempt });
      L.info(`第 ${attempt} 次：验证码识别为 "${code}"（方式：${used}）`);
      await fillCaptcha(page, code);
      outcome = await submitAndRead(page, cfg, L);

      if (outcome.type === 'captcha-error') {
        L.warn(`第 ${attempt} 次提交：验证码未被接受，刷新后重试`);
        await reloadCaptcha(page);
        await sleep(rand(800, 1600));
        continue;
      }
      break;
    }

    if (outcome.type === 'pending') {
      outcome = { type: 'error', message: '提交后页面长时间未返回可识别的结果' };
    }

    await saveArtifacts(page, runDir, cfg, 'result');
    fs.writeFileSync(path.join(runDir, 'result.txt'), outcome.text || outcome.message || '', 'utf8');

    let fields = {};
    if (outcome.type === 'result') {
      fields = { ...outcome.fields };
      const domFields = await extractDomFields(page);
      for (const [k, v] of Object.entries(domFields)) {
        if (v && !(k in fields) && /status|application|case|updated|passport|surname/i.test(k)) fields[k] = v;
      }
      outcome.fields = fields;
    }

    // 结果摘要（不含完整案号，便于拖到日志/通知里排查）
    fs.writeFileSync(path.join(runDir, 'result.json'), JSON.stringify({
      type: outcome.type,
      caseMasked: maskCaseNumber(cfg.caseNumber),
      visaType: String(cfg.visaType).toUpperCase(),
      fields,
      message: outcome.message || '',
      at: new Date().toISOString(),
    }, null, 2), 'utf8');

    return { outcome, runDir, fields, attempts };
  } finally {
    await closeBrowser(handle, cfg, L);
  }
}
