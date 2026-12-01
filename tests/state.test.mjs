import test from 'node:test';
import assert from 'node:assert/strict';
import {
  caseKey, normalizeFieldValue, pickStatusFields, computeStatusChange,
  zonedParts, dateKeyInTz, nextDailyAt, nextSummaryAt, formatDateTimeInTz,
  createPeriodStats, recordPeriodRun,
} from '../src/state.js';

test('caseKey 稳定且不包含原始案号', () => {
  const a = caseKey('NIV', 'AA00ABCDEF');
  const b = caseKey('NIV', 'AA00ABCDEF');
  assert.equal(a, b);
  assert.equal(a.length, 16);
  assert.ok(!a.includes('AA00ABCDEF'));
  assert.notEqual(caseKey('NIV', 'AA00ABCDEF'), caseKey('IV', 'AA00ABCDEF'));
});

test('normalizeFieldValue 折叠空白与换行', () => {
  assert.equal(normalizeFieldValue('  Issued \n\n'), 'Issued');
  assert.equal(normalizeFieldValue('Your visa   has been\r\nissued'), 'Your visa has been issued');
  assert.equal(normalizeFieldValue(null), '');
});

test('pickStatusFields 只保留有值字段且保持顺序', () => {
  const picked = pickStatusFields({ Status: 'Issued', StatusDetails: '', 'Case Last Updated': '02-Jan-2025' });
  assert.deepEqual(Object.keys(picked), ['Status', 'Case Last Updated']);
});

test('首次运行返回 baseline', () => {
  const change = computeStatusChange({ previous: null, fields: { Status: 'Issued' } });
  assert.equal(change.kind, 'baseline');
  assert.deepEqual(change.changes, []);
});

test('状态变化被识别', () => {
  const previous = { fields: { Status: 'Ready', 'Case Last Updated': '01-Jan-2025' } };
  const change = computeStatusChange({
    previous,
    fields: { Status: 'Issued', 'Case Last Updated': '02-Jan-2025' },
  });
  assert.equal(change.kind, 'changed');
  assert.equal(change.changes.length, 2);
  assert.deepEqual(change.changes[0], { key: 'Status', from: 'Ready', to: 'Issued' });
});

test('仅空白/大小写差异不算变化', () => {
  const previous = { fields: { Status: 'Issued', StatusDetails: 'your visa  has been issued' } };
  const change = computeStatusChange({
    previous,
    fields: { Status: ' Issued ', StatusDetails: 'Your visa has been issued' },
  });
  // Status 只差空格 → 归一化后相同；StatusDetails 大小写不同 → 视为变化（保留原始信息）
  assert.equal(change.kind, 'changed');
  assert.deepEqual(change.changes.map((c) => c.key), ['StatusDetails']);
});

test('状态字段完全不差时返回 unchanged', () => {
  const previous = { fields: { Status: 'Issued' } };
  const change = computeStatusChange({ previous, fields: { Status: 'Issued' } });
  assert.equal(change.kind, 'unchanged');
});

test('新增字段（旧状态为空）视为变化', () => {
  const previous = { fields: { Status: 'Ready' } };
  const change = computeStatusChange({
    previous,
    fields: { Status: 'Ready', 'Case Last Updated': '02-Jan-2025' },
  });
  assert.equal(change.kind, 'changed');
  assert.deepEqual(change.changes[0], { key: 'Case Last Updated', from: '(空)', to: '02-Jan-2025' });
});

test('dateKeyInTz 按上海时区取日期', () => {
  assert.equal(dateKeyInTz(new Date('2026-11-30T15:30:00Z'), 'Asia/Shanghai'), '2026-11-30');
  assert.equal(dateKeyInTz(new Date('2026-11-30T16:30:00Z'), 'Asia/Shanghai'), '2026-12-01');
});

test('zonedParts 返回指定时区的时分', () => {
  const p = zonedParts(new Date('2026-11-30T11:00:00Z'), 'Asia/Shanghai');
  assert.equal(p.year, 2026);
  assert.equal(p.hour, 19);
});

test('nextDailyAt：未到点返回今天，已过点返回明天', () => {
  const tz = 'Asia/Shanghai';
  // 上海 18:00 → 当天 22:00
  const before = nextDailyAt(new Date('2026-11-30T10:00:00Z'), '22:00', tz);
  assert.equal(before.toISOString(), '2026-11-30T14:00:00.000Z');
  // 上海 23:00 → 次日 22:00
  const after = nextDailyAt(new Date('2026-11-30T15:00:00Z'), '22:00', tz);
  assert.equal(after.toISOString(), '2026-12-01T14:00:00.000Z');
});

test('nextSummaryAt 支持每天多个总结时间点', () => {
  const tz = 'Asia/Shanghai';
  // 上海 09:00 → 下一个是 10:30
  const a = nextSummaryAt(new Date('2026-12-01T01:00:00Z'), ['10:30', '22:00'], tz);
  assert.equal(a.toISOString(), '2026-12-01T02:30:00.000Z');
  // 上海 23:00 → 次日 10:30
  const b = nextSummaryAt(new Date('2026-12-01T15:00:00Z'), ['10:30', '22:00'], tz);
  assert.equal(b.toISOString(), '2026-12-02T02:30:00.000Z');
});

test('formatDateTimeInTz 输出指定时区时间', () => {
  assert.equal(formatDateTimeInTz(new Date('2026-12-01T02:30:00Z'), 'Asia/Shanghai'), '2026-12-01 10:30');
});

test('recordPeriodRun 统计成功与失败', () => {
  let stats = createPeriodStats('2026-12-01T00:00:00.000Z');
  stats = recordPeriodRun(stats, { type: 'result', fields: { Status: 'Refused' } });
  stats = recordPeriodRun(stats, { type: 'result', fields: { Status: 'Issued' } });
  stats = recordPeriodRun(stats, { type: 'not-found', fields: {}, message: 'Your search did not return any data.' });
  assert.equal(stats.runs, 3);
  assert.equal(stats.failures, 1);
  assert.deepEqual(stats.statusCounts, { Refused: 1, Issued: 1 });
  assert.equal(stats.lastStatus, 'Issued');
  assert.match(stats.lastFailureReason, /did not return any data/);
  assert.ok(stats.firstAt);
  assert.ok(stats.lastAt);
});
