// 定时监控：循环查询 → 比较状态 → 有变化时通知。
import { runQuery } from './query.js';
import { caseKey, loadState, saveState, computeStatusChange, pickStatusFields } from './state.js';
import { notifyAll, buildStatusPayload, buildFailurePayload } from './notify.js';
import { maskCaseNumber, nowLocal, rand } from './util.js';
import { CEAC_URL } from './ceac.js';

/** 下一轮间隔（毫秒）：基础间隔 ± 随机抖动，且不低于下限。 */
export function computeNextDelay(monitor) {
  const base = Number(monitor.intervalMinutes) || 240;
  const jitter = Number(monitor.jitterMinutes) || 0;
  const min = Number(monitor.minIntervalMinutes) || 60;
  const minutes = Math.max(min, base + rand(-jitter, jitter));
  return Math.round(minutes * 60 * 1000);
}

/** 可被 Ctrl+C / SIGTERM 打断的睡眠。 */
export function interruptibleSleep(ms, log) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (reason) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      process.off('SIGINT', onSignal);
      process.off('SIGTERM', onSignal);
      resolve(reason);
    };
    const onSignal = () => { log?.info('收到停止信号，正在退出监控…'); finish('signal'); };
    const timer = setTimeout(() => finish('timeout'), ms);
    process.on('SIGINT', onSignal);
    process.on('SIGTERM', onSignal);
  });
}

/**
 * 运行监控主循环。
 * @param {object} cfg 完整配置
 * @param {{log:object, runOnce?:boolean, maxRuns?:number}} options
 */
export async function runMonitor(cfg, { log, runOnce = false, maxRuns } = {}) {
  const limit = Number.isFinite(maxRuns) ? maxRuns : (Number(cfg.monitor.maxRuns) || 0);
  const key = caseKey(cfg.visaType, cfg.caseNumber);
  const caseMasked = maskCaseNumber(cfg.caseNumber);
  const label = `${cfg.location || String(cfg.visaType).toUpperCase()} / ${String(cfg.visaType).toUpperCase()}`;

  let runCount = 0;
  let failures = 0;
  let stoppedBySignal = false;

  log.section(`监控启动：${label}，间隔 ${cfg.monitor.intervalMinutes}±${cfg.monitor.jitterMinutes} 分钟（Ctrl+C 停止）`);

  for (;;) {
    runCount += 1;
    log.info(`第 ${runCount} 轮查询开始（${nowLocal()}）`);

    let state = loadState(cfg.monitor.stateFile);
    try {
      const { outcome, fields } = await runQuery(cfg, { log });

      if (outcome.type === 'result') {
        failures = 0;
        const previous = state && state.caseKey === key ? state : null;
        const change = computeStatusChange({
          previous,
          fields,
          statusFields: cfg.monitor.statusFields,
        });
        const nextFields = pickStatusFields(fields, cfg.monitor.statusFields);

        const shouldNotify = change.kind === 'changed'
          || (change.kind === 'baseline' && cfg.monitor.notifyOnFirstRun);

        if (shouldNotify) {
          const payload = buildStatusPayload({
            label, caseMasked, fields: nextFields, changes: change.changes, url: CEAC_URL,
          });
          await notifyAll(cfg, payload, log);
        } else {
          log.info(change.kind === 'baseline' ? '已记录状态基线（notifyOnFirstRun=false，不发送通知）' : '状态无变化');
        }

        state = {
          version: 1,
          caseKey: key,
          caseMasked,
          visaType: String(cfg.visaType).toUpperCase(),
          location: cfg.location || '',
          fields: nextFields,
          updatedAt: new Date().toISOString(),
          runCount: (state?.runCount || 0) + 1,
          consecutiveFailures: 0,
          lastNotifiedAt: shouldNotify ? new Date().toISOString() : (state?.lastNotifiedAt || null),
        };
        saveState(cfg.monitor.stateFile, state);
      } else {
        // 查无记录 / 表单校验失败等，属于配置或数据问题，不计为网络失败但记录日志
        failures += 1;
        log.warn(`本轮未取得结果：${outcome.type}${outcome.message ? ` - ${outcome.message}` : ''}`);
        if (state) {
          state = { ...state, runCount: (state.runCount || 0) + 1, consecutiveFailures: failures };
          saveState(cfg.monitor.stateFile, state);
        }
        await maybeNotifyFailure(cfg, log, failures, { label, caseMasked, message: outcome.message || outcome.type });
      }
    } catch (e) {
      failures += 1;
      log.error(`第 ${runCount} 轮失败：${e.message}`);
      await maybeNotifyFailure(cfg, log, failures, { label, caseMasked, message: e.message });
    }

    if (runOnce || (limit > 0 && runCount >= limit)) break;

    const delay = computeNextDelay(cfg.monitor);
    log.info(`下次查询：${new Date(Date.now() + delay).toLocaleString('zh-CN', { hour12: false })}（约 ${Math.round(delay / 60000)} 分钟后）`);
    const reason = await interruptibleSleep(delay, log);
    if (reason === 'signal') { stoppedBySignal = true; break; }
  }

  log.section(`监控结束（共 ${runCount} 轮，失败 ${failures} 次）`);
  return { runs: runCount, failures, stoppedBySignal };
}

async function maybeNotifyFailure(cfg, log, failures, { label, caseMasked, message }) {
  if (!cfg.monitor.notifyOnFailure) return;
  const every = Math.max(1, Number(cfg.monitor.failureNotifyEvery) || 3);
  if (failures % every !== 0) return;
  await notifyAll(cfg, buildFailurePayload({ label, caseMasked, message, url: CEAC_URL }), log);
}
