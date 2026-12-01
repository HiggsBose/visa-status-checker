// 监控状态：持久化上次查询结果，并计算与本次结果的差异。
//
// 隐私设计：状态文件只存案号的 SHA-256 前缀（caseKey）与脱敏案号，
// 不落盘完整案号 / 护照号 / 姓氏。
import fs from 'node:fs';
import path from 'node:path';
import { ensureDir, sha256Hex } from './util.js';

export const STATUS_FIELDS = ['Status', 'StatusDetails', 'Case Last Updated'];

export function caseKey(visaType, caseNumber) {
  return sha256Hex(`${String(visaType).toUpperCase()}:${String(caseNumber).trim().toUpperCase()}`).slice(0, 16);
}

export function normalizeFieldValue(v) {
  return String(v ?? '').replace(/\s+/g, ' ').trim();
}

/** 挑出需要比对的字段（只保留有值的，且按固定顺序）。 */
export function pickStatusFields(fields = {}, keys = STATUS_FIELDS) {
  const out = {};
  for (const key of keys) {
    const v = normalizeFieldValue(fields[key]);
    if (v) out[key] = v;
  }
  return out;
}

/**
 * 计算状态差异。
 * @returns {{kind:'baseline'|'changed'|'unchanged', changes:Array<{key:string,from:string,to:string}>}}
 */
export function computeStatusChange({ previous, fields, statusFields = STATUS_FIELDS }) {
  const next = pickStatusFields(fields, statusFields);
  if (!previous || !previous.fields) return { kind: 'baseline', changes: [], next };
  const prev = previous.fields || {};
  const changes = [];
  for (const key of statusFields) {
    const from = normalizeFieldValue(prev[key]);
    const to = normalizeFieldValue(next[key]);
    if (from !== to) changes.push({ key, from: from || '(空)', to: to || '(空)' });
  }
  return { kind: changes.length ? 'changed' : 'unchanged', changes, next };
}

export function loadState(file) {
  try {
    if (!fs.existsSync(file)) return null;
    const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function saveState(file, state) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

/** 构造本轮结束后的新状态。 */
export function nextState({ previous, caseKey: key, caseMasked, visaType, location, fields, runCount, failures, now }) {
  return {
    version: 1,
    caseKey: key,
    caseMasked,
    visaType,
    location,
    fields: pickStatusFields(fields || {}, STATUS_FIELDS),
    updatedAt: now || new Date().toISOString(),
    runCount: (previous?.runCount || 0) + (runCount ?? 1),
    consecutiveFailures: failures ?? 0,
    lastNotifiedAt: previous?.lastNotifiedAt || null,
  };
}

// ---- 时区与每日统计 ----

/** 按指定时区拆出年月日时分秒（不引入第三方依赖）。 */
export function zonedParts(date, tz = 'Asia/Shanghai') {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(date);
  const get = (type) => Number(parts.find((p) => p.type === type)?.value);
  return {
    year: get('year'), month: get('month'), day: get('day'),
    hour: get('hour'), minute: get('minute'), second: get('second'),
  };
}

/** 指定时区下的日期键 YYYY-MM-DD。 */
export function dateKeyInTz(date = new Date(), tz = 'Asia/Shanghai') {
  const p = zonedParts(date, tz);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/**
 * 下一个每日固定时刻（按时区计算）。
 * 对固定偏移时区（如 Asia/Shanghai）精确；有 DST 的时区在切换日可能有 1 小时误差。
 */
export function nextDailyAt(now, hhmm = '22:00', tz = 'Asia/Shanghai') {
  const [hour, minute] = String(hhmm).split(':').map(Number);
  const p = zonedParts(now, tz);
  const wallNow = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const offset = wallNow - now.getTime(); // 时区偏移（东八区为 +8h）
  const targetWall = Date.UTC(p.year, p.month - 1, p.day, hour, minute, 0);
  let target = targetWall - offset;
  if (target <= now.getTime()) target += 24 * 3600 * 1000;
  return new Date(target);
}

export function loadJsonFile(file) {
  try {
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

export function saveJsonFile(file, value) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

/** 下一个总结时间点（支持每天多个时间，如 10:30 / 22:00）。 */
export function nextSummaryAt(now, times = ['22:00'], tz = 'Asia/Shanghai') {
  const list = (Array.isArray(times) ? times : [times]).filter(Boolean);
  if (!list.length) return nextDailyAt(now, '22:00', tz);
  return list
    .map((t) => nextDailyAt(now, t, tz))
    .reduce((a, b) => (a.getTime() <= b.getTime() ? a : b));
}

/** 指定时区的 "YYYY-MM-DD HH:mm"。 */
export function formatDateTimeInTz(dateLike, tz = 'Asia/Shanghai') {
  const d = dateLike instanceof Date ? dateLike : new Date(dateLike);
  if (Number.isNaN(d.getTime())) return String(dateLike || '');
  const p = zonedParts(d, tz);
  const pad = (n) => String(n).padStart(2, '0');
  return `${p.year}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}`;
}

export function createPeriodStats(periodStart) {
  return {
    periodStart: periodStart || new Date().toISOString(),
    runs: 0, failures: 0, statusCounts: {},
    lastStatus: '', lastFailureReason: '', firstAt: null, lastAt: null,
  };
}

/** 读取区间统计；文件不存在返回 null（由调用方决定初始化/迁移）。 */
export function loadPeriodStats(file) {
  const raw = loadJsonFile(file);
  if (!raw || typeof raw !== 'object') return null;
  return {
    ...createPeriodStats(raw.periodStart),
    ...raw,
    statusCounts: { ...(raw.statusCounts || {}) },
  };
}

/** 记录一次查询（成功记录状态分布，失败计入 failures 并记下原因）。 */
export function recordPeriodRun(stats, { type, fields, message }) {
  const next = { ...stats, statusCounts: { ...(stats.statusCounts || {}) } };
  next.runs += 1;
  const nowIso = new Date().toISOString();
  next.firstAt = next.firstAt || nowIso;
  next.lastAt = nowIso;
  if (type === 'result') {
    const status = normalizeFieldValue(fields?.Status) || '(未知)';
    next.statusCounts[status] = (next.statusCounts[status] || 0) + 1;
    next.lastStatus = status;
  } else {
    next.failures = (next.failures || 0) + 1;
    next.lastFailureReason = String(message || type || '未知原因').slice(0, 300);
  }
  return next;
}

export function savePeriodStats(file, stats) {
  saveJsonFile(file, stats);
}
