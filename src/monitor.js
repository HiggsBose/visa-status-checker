// 定时监控：循环查询 → 比较状态 → 首次完整状态 / 变更通知 + 5 分钟提醒 / 每日总结。
import fs from 'node:fs';
import path from 'node:path';
import { runQuery } from './query.js';
import {
  caseKey, loadState, saveState, computeStatusChange, pickStatusFields,
  loadDailyStats, recordDailyRun, saveDailyStats, nextDailyAt,
} from './state.js';
import { notifyAll, buildStatusPayload, buildFailurePayload, buildDailySummaryPayload } from './notify.js';
import { maskCaseNumber, nowLocal, rand, ensureDir } from './util.js';
import { CEAC_URL } from './ceac.js';

/** 下一轮间隔（毫秒）：基础间隔 ± 随机抖动，且不低于下限。 */
export function computeNextDelay(monitor) {
  const base = Number(monitor.intervalMinutes) || 60;
  const jitter = Number(monitor.jitterMinutes) || 0;
  const min = Number(monitor.minIntervalMinutes) || 30;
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

/** 单实例锁：避免重复启动多个监控进程（例如同时设置了开机自启）。 */
export function acquireLock(file) {
  try {
    if (fs.existsSync(file)) {
      const pid = Number(fs.readFileSync(file, 'utf8').trim());
      if (pid && pid !== process.pid) {
        try {
          process.kill(pid, 0);
          return { ok: false, pid };
        } catch {
          // 进程已退出，接管锁
        }
      }
    }
  } catch { /* 读锁失败时继续尝试写 */ }
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, String(process.pid), 'utf8');
  return { ok: true };
}

export function releaseLock(file) {
  try { fs.unlinkSync(file); } catch { /* 已删除 */ }
}

/**
 * 每日定时任务：到点执行 onFire，然后安排下一天。
 * 返回 { stop } 用于退出时清理。
 */
export function scheduleDailySummary(cfg, log, onFire) {
  const tz = cfg.monitor.timeZone || 'Asia/Shanghai';
  const time = cfg.monitor.dailySummaryTime || '22:00';
  let timer = null;
  let stopped = false;

  const schedule = () => {
    if (stopped) return;
    const next = nextDailyAt(new Date(), time, tz);
    const delay = Math.max(1000, next.getTime() - Date.now());
    log.info(`每日总结将在 ${next.toLocaleString('zh-CN', { timeZone: tz, hour12: false })} 发送（约 ${Math.round(delay / 60000)} 分钟后）`);
    timer = setTimeout(async () => {
      if (stopped) return;
      try {
        await onFire();
      } catch (e) {
        log.error(`每日总结发送失败：${e.message}`);
      }
      schedule();
    }, delay);
    timer.unref?.();
  };

  schedule();
  return { stop() { stopped = true; if (timer) clearTimeout(timer); } };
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
  const tz = cfg.monitor.timeZone || 'Asia/Shanghai';
  const reminderMinutes = Number(cfg.monitor.changeReminderMinutes) || 0;
  const lockFile = path.join(path.dirname(cfg.monitor.stateFile), 'monitor.lock');

  const lock = acquireLock(lockFile);
  if (!lock.ok) {
    log.error(`已有监控进程在运行（pid=${lock.pid}），本次退出。若确认已退出，删除 ${lockFile} 后重试。`);
    return { runs: 0, failures: 0, stoppedBySignal: false, alreadyRunning: true };
  }

  let runCount = 0;
  let failures = 0;
  let blockedStreak = 0;
  let stoppedBySignal = false;
  let state = loadState(cfg.monitor.stateFile);
  let dailyTimer = null;

  try {
    log.section(`监控启动：${label}，每 ${cfg.monitor.intervalMinutes}±${cfg.monitor.jitterMinutes} 分钟查询一次（Ctrl+C 停止）`);

    if (!runOnce) {
      dailyTimer = scheduleDailySummary(cfg, log, async () => {
        const stats = loadDailyStats(cfg.monitor.dailyStatsFile, tz);
        log.info(`发送每日总结：${stats.date}，共 ${stats.runs} 次查询`);
        await notifyAll(cfg, buildDailySummaryPayload({ label, stats }), log);
      });
    }

    for (;;) {
      // 启动冷却：刚启动时先不查询，避免撞上 Cloudflare 封禁（封禁会因持续请求被刷新）
      if (runCount === 0 && !runOnce) {
        const startupDelay = Number(cfg.monitor.startupDelayMinutes) || 0;
        if (startupDelay > 0) {
          log.info(`启动冷却：${startupDelay} 分钟内不发起查询（等待潜在封禁解除）`);
          const reason = await interruptibleSleep(startupDelay * 60 * 1000, log);
          if (reason === 'signal') { stoppedBySignal = true; break; }
        }
      }
      runCount += 1;
      log.info(`第 ${runCount} 轮查询开始（${nowLocal()}）`);

      let outcome;
      let fields = {};
      try {
        const result = await runQuery(cfg, { log });
        outcome = result.outcome;
        fields = result.fields || {};
      } catch (e) {
        outcome = { type: 'error', message: e.message };
      }

      // 每次查询都计入当日统计
      const daily = recordDailyRun(loadDailyStats(cfg.monitor.dailyStatsFile, tz), { type: outcome.type, fields });
      saveDailyStats(cfg.monitor.dailyStatsFile, daily);

      if (outcome.type === 'result') {
        failures = 0;
        const previous = state && state.caseKey === key ? state : null;
        const change = computeStatusChange({ previous, fields, statusFields: cfg.monitor.statusFields });
        const nextFields = pickStatusFields(fields, cfg.monitor.statusFields);

        if (!previous) {
          // 第一次查询：完整状态通知
          if (cfg.monitor.notifyOnFirstRun) {
            log.info('首次查询：发送完整状态通知');
            await notifyAll(cfg, buildStatusPayload({ kind: 'initial', label, caseMasked, fields: nextFields, changes: [], url: CEAC_URL }), log);
          } else {
            log.info('已记录状态基线（notifyOnFirstRun=false，不发送通知）');
          }
        } else if (change.kind === 'changed') {
          const diff = change.changes.map((c) => `${c.key}: ${c.from} → ${c.to}`).join('；');
          log.info(`状态发生变化：${diff}`);
          await notifyAll(cfg, buildStatusPayload({ kind: 'changed', label, caseMasked, fields: nextFields, changes: change.changes, url: CEAC_URL }), log);

          // 变更后隔一段时间再提醒一次，避免漏看
          if (reminderMinutes > 0) {
            log.info(`将在 ${reminderMinutes} 分钟后再次发送提醒`);
            const reason = await interruptibleSleep(reminderMinutes * 60 * 1000, log);
            if (reason === 'signal') { stoppedBySignal = true; break; }
            await notifyAll(cfg, buildStatusPayload({ kind: 'reminder', label, caseMasked, fields: nextFields, changes: change.changes, url: CEAC_URL }), log);
          }
        } else {
          log.info('状态无变化，不发送通知');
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
          lastNotifiedAt: state?.lastNotifiedAt || null,
        };
        saveState(cfg.monitor.stateFile, state);
      } else {
        failures += 1;
        log.warn(`本轮未取得结果：${outcome.type}${outcome.message ? ` - ${outcome.message}` : ''}`);
        if (state) {
          state = { ...state, runCount: (state.runCount || 0) + 1, consecutiveFailures: failures };
          saveState(cfg.monitor.stateFile, state);
        }
        const every = Math.max(1, Number(cfg.monitor.failureNotifyEvery) || 3);
        if (cfg.monitor.notifyOnFailure && failures % every === 0) {
          await notifyAll(cfg, buildFailurePayload({ label, caseMasked, message: outcome.message || outcome.type, url: CEAC_URL }), log);
        }
      }

      if (runOnce || (limit > 0 && runCount >= limit)) break;

      // Cloudflare 封禁会因持续请求不断刷新，检测到封禁时指数退避
      const blocked = outcome.type === 'error' && /封禁|blocked/i.test(outcome.message || '');
      let delay;
      if (blocked && cfg.monitor.blockBackoff !== false) {
        blockedStreak += 1;
        const maxBackoff = Number(cfg.monitor.blockBackoffMaxMinutes) || 360;
        const interval = Number(cfg.monitor.intervalMinutes) || 60;
        const backoffMinutes = Math.min(maxBackoff, interval * 2 ** Math.min(blockedStreak, 6));
        delay = Math.round(backoffMinutes * 60 * 1000);
        log.warn(`检测到 Cloudflare 封禁，退避 ${Math.round(backoffMinutes)} 分钟后再试（连续第 ${blockedStreak} 次）`);
      } else {
        blockedStreak = 0;
        delay = computeNextDelay(cfg.monitor);
      }
      log.info(`下次查询：${new Date(Date.now() + delay).toLocaleString('zh-CN', { hour12: false })}（约 ${Math.round(delay / 60000)} 分钟后）`);
      const reason = await interruptibleSleep(delay, log);
      if (reason === 'signal') { stoppedBySignal = true; break; }
    }
  } finally {
    dailyTimer?.stop();
    releaseLock(lockFile);
  }

  log.section(`监控结束（共 ${runCount} 轮，失败 ${failures} 次）`);
  return { runs: runCount, failures, stoppedBySignal };
}
