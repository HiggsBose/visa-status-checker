// 计时：从"开始计时"（默认程序首次运行当天，或手动配置的面签日期）到 Issued 的天数。
//
// 只记录日期与状态文本，不保存个人信息。
import fs from 'node:fs';
import path from 'node:path';
import { ensureDir, nowLocal } from './util.js';

/** 指定时区下的日期键 YYYY-MM-DD。 */
export function dateOnly(date = new Date(), tz = 'Asia/Shanghai') {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function parseDateOnly(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || '').trim());
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

/** 包含首尾的天数：同一天 = 1 天，次日 = 2 天。 */
export function daysBetweenInclusive(startDate, endDate) {
  const a = parseDateOnly(startDate);
  const b = parseDateOnly(endDate);
  if (a === null || b === null) return null;
  return Math.round((b - a) / 86400000) + 1;
}

export function statusMatches(status, list = []) {
  const s = String(status || '').trim().toLowerCase();
  if (!s) return false;
  return list.some((x) => String(x || '').trim().toLowerCase() === s);
}

export function loadTracking(file) {
  try {
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

export function saveTracking(file, tracking) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(tracking, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

/**
 * 初始化计时。
 * @param {{interviewDate?:string, today:string}} opts 生效的起始日期优先用面签日期
 */
export function initTracking({ interviewDate = '', today }) {
  const startDate = String(interviewDate || '').trim() || today;
  return {
    version: 1,
    startDate,
    startSource: interviewDate ? 'interview' : 'first-run',
    interviewDate: interviewDate || '',
    refusedAt: null,
    issuedAt: null,
    lastStatus: '',
    observations: [],
  };
}

/** 记录一天的状态（同一天多次查询只保留最后一次）。 */
export function recordObservation(tracking, { status, date }) {
  const t = {
    ...tracking,
    observations: Array.isArray(tracking.observations) ? [...tracking.observations] : [],
  };
  t.lastStatus = String(status || '');
  const idx = t.observations.findIndex((o) => o.date === date);
  if (idx >= 0) t.observations[idx] = { date, status: t.lastStatus };
  else t.observations.push({ date, status: t.lastStatus });
  return t;
}

/** 首次观察到 Refused / Issued 的日期（只写一次，之后不覆盖）。 */
export function detectMilestones(tracking, { refusedStatuses = ['Refused'], issuedStatuses = ['Issued'] } = {}) {
  const t = { ...tracking };
  const latestDate = t.observations?.length ? t.observations[t.observations.length - 1].date : null;
  if (!t.refusedAt && statusMatches(t.lastStatus, refusedStatuses)) t.refusedAt = latestDate;
  if (!t.issuedAt && statusMatches(t.lastStatus, issuedStatuses)) t.issuedAt = latestDate;
  return t;
}

/**
 * 生成计时报告。
 * @returns {{label, startDate, startSource, interviewDate, refusedAt, issuedAt, today,
 *   currentDay, daysFromStartToIssued, daysFromRefusedToIssued, status, text, markdown}}
 */
export function buildTimingReport(tracking, { label = '', now = new Date(), tz = 'Asia/Shanghai' } = {}) {
  const today = dateOnly(now, tz);
  const startDate = tracking.startDate;
  const currentDay = daysBetweenInclusive(startDate, today);
  const daysFromStartToIssued = tracking.issuedAt ? daysBetweenInclusive(startDate, tracking.issuedAt) : null;
  const daysFromRefusedToIssued = (tracking.refusedAt && tracking.issuedAt)
    ? daysBetweenInclusive(tracking.refusedAt, tracking.issuedAt)
    : null;

  const sourceText = tracking.startSource === 'interview' ? '面签日期（手动配置）' : '程序首次运行当天';
  const lines = [`开始计时：${startDate}（${sourceText}）`];
  if (tracking.interviewDate) lines.push(`面签日期：${tracking.interviewDate}`);
  lines.push(`当前日期：${today}（第 ${currentDay} 天）`);
  lines.push(`当前状态：${tracking.lastStatus || '未知'}`);
  if (tracking.refusedAt) lines.push(`首次 Refused：${tracking.refusedAt}`);
  if (tracking.issuedAt) lines.push(`首次 Issued：${tracking.issuedAt}`);
  lines.push('');
  if (daysFromRefusedToIssued !== null) {
    lines.push(`从 Refused 到 Issued：${daysFromRefusedToIssued} 天`);
  } else if (!tracking.issuedAt) {
    lines.push('从 Refused 到 Issued：尚未 Issued');
  } else {
    lines.push('从 Refused 到 Issued：未观察到 Refused 状态');
  }
  if (daysFromStartToIssued !== null) {
    lines.push(`从开始计时到 Issued：${daysFromStartToIssued} 天`);
  } else {
    lines.push(`从开始计时至今：${currentDay} 天（尚未 Issued）`);
  }

  const markdown = [
    '# 美签状态计时报告',
    '',
    `- 查询对象：${label || '(未设置)'}`,
    `- 开始计时：${startDate}（${sourceText}）`,
    tracking.interviewDate ? `- 面签日期：${tracking.interviewDate}` : '- 面签日期：未配置',
    `- 当前日期：${today}（第 ${currentDay} 天）`,
    `- 当前状态：${tracking.lastStatus || '未知'}`,
    tracking.refusedAt ? `- 首次 Refused：${tracking.refusedAt}` : '- 首次 Refused：未观察到',
    tracking.issuedAt ? `- 首次 Issued：${tracking.issuedAt}` : '- 首次 Issued：尚未',
    '',
    '## 结果',
    daysFromRefusedToIssued !== null
      ? `- 从 Refused 到 Issued：**${daysFromRefusedToIssued} 天**`
      : '- 从 Refused 到 Issued：尚未完成',
    daysFromStartToIssued !== null
      ? `- 从开始计时到 Issued：**${daysFromStartToIssued} 天**`
      : `- 从开始计时至今：${currentDay} 天`,
    '',
    '## 状态历史',
    ...(tracking.observations || []).map((o) => `- ${o.date}：${o.status || '(空)'}`),
  ].join('\n');

  return {
    label,
    startDate,
    startSource: tracking.startSource,
    interviewDate: tracking.interviewDate || '',
    refusedAt: tracking.refusedAt || null,
    issuedAt: tracking.issuedAt || null,
    today,
    currentDay,
    daysFromStartToIssued,
    daysFromRefusedToIssued,
    status: tracking.lastStatus || '',
    text: lines.join('\n'),
    markdown,
  };
}

/** 保存报告到文件（Markdown）。 */
export function saveReport(file, report) {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, report.markdown + `\n\n生成时间：${nowLocal()}\n`, 'utf8');
}

/** 每日总结里追加的一行计时信息。 */
export function formatTimingLine(tracking, { now = new Date(), tz = 'Asia/Shanghai' } = {}) {
  if (!tracking) return '';
  const day = daysBetweenInclusive(tracking.startDate, dateOnly(now, tz));
  if (!day) return '';
  const source = tracking.startSource === 'interview' ? '面签日期' : '程序首日';
  return `计时：第 ${day} 天（自 ${tracking.startDate}，${source}），当前状态 ${tracking.lastStatus || '未知'}`;
}
