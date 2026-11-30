import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dateOnly, parseDateOnly, daysBetweenInclusive, statusMatches,
  initTracking, recordObservation, detectMilestones, buildTimingReport,
  formatTimingLine,
} from '../src/tracking.js';

const TZ = 'Asia/Shanghai';

test('dateOnly 按上海时区取日期', () => {
  assert.equal(dateOnly(new Date('2026-11-30T15:30:00Z'), TZ), '2026-11-30');
  assert.equal(dateOnly(new Date('2026-11-30T16:30:00Z'), TZ), '2026-12-01');
});

test('parseDateOnly 解析与拒绝非法格式', () => {
  assert.equal(parseDateOnly('2026-01-01'), Date.UTC(2026, 0, 1));
  assert.equal(parseDateOnly('2026/01/01'), null);
  assert.equal(parseDateOnly(''), null);
});

test('daysBetweenInclusive：同日为 1 天，次日为 2 天', () => {
  assert.equal(daysBetweenInclusive('2026-01-01', '2026-01-01'), 1);
  assert.equal(daysBetweenInclusive('2026-01-01', '2026-01-02'), 2);
  assert.equal(daysBetweenInclusive('2026-01-01', '2026-01-31'), 31);
  assert.equal(daysBetweenInclusive('2026-01-01', '2026-03-01'), 60);
  assert.equal(daysBetweenInclusive('bad', '2026-01-01'), null);
});

test('statusMatches 忽略大小写与空格', () => {
  assert.equal(statusMatches('Issued', ['issued']), true);
  assert.equal(statusMatches(' Refused ', ['Refused']), true);
  assert.equal(statusMatches('Administrative Processing', ['Issued']), false);
  assert.equal(statusMatches('', ['Issued']), false);
});

test('initTracking：默认首日 / 手动面签日期', () => {
  const a = initTracking({ today: '2026-11-30' });
  assert.equal(a.startDate, '2026-11-30');
  assert.equal(a.startSource, 'first-run');
  assert.equal(a.issuedAt, null);

  const b = initTracking({ interviewDate: '2026-10-01', today: '2026-11-30' });
  assert.equal(b.startDate, '2026-10-01');
  assert.equal(b.startSource, 'interview');
});

test('recordObservation 同一天只保留最后一次状态', () => {
  let t = initTracking({ today: '2026-11-30' });
  t = recordObservation(t, { status: 'Refused', date: '2026-11-30' });
  t = recordObservation(t, { status: 'Administrative Processing', date: '2026-11-30' });
  t = recordObservation(t, { status: 'Issued', date: '2026-12-05' });
  assert.equal(t.observations.length, 2);
  assert.equal(t.observations[0].status, 'Administrative Processing');
  assert.equal(t.lastStatus, 'Issued');
});

test('detectMilestones 记录首次 Refused 与 Issued，且不覆盖', () => {
  let t = initTracking({ today: '2026-11-30' });
  t = recordObservation(t, { status: 'Refused', date: '2026-11-30' });
  t = detectMilestones(t, { refusedStatuses: ['Refused'], issuedStatuses: ['Issued'] });
  assert.equal(t.refusedAt, '2026-11-30');

  t = recordObservation(t, { status: 'Issued', date: '2026-12-20' });
  t = detectMilestones(t, { refusedStatuses: ['Refused'], issuedStatuses: ['Issued'] });
  assert.equal(t.issuedAt, '2026-12-20');

  // 再次观察不会被覆盖
  t = recordObservation(t, { status: 'Issued', date: '2026-12-25' });
  t = detectMilestones(t, { refusedStatuses: ['Refused'], issuedStatuses: ['Issued'] });
  assert.equal(t.issuedAt, '2026-12-20');
});

test('buildTimingReport：Refused → Issued 天数与开始计时天数', () => {
  let t = initTracking({ interviewDate: '2026-09-15', today: '2026-09-20' });
  t = recordObservation(t, { status: 'Refused', date: '2026-09-15' });
  t = detectMilestones(t, { refusedStatuses: ['Refused'], issuedStatuses: ['Issued'] });
  t = recordObservation(t, { status: 'Issued', date: '2026-10-05' });
  t = detectMilestones(t, { refusedStatuses: ['Refused'], issuedStatuses: ['Issued'] });

  const r = buildTimingReport(t, { label: 'CHINA, BEIJING / NIV', now: new Date('2026-10-05T10:00:00+08:00'), tz: TZ });
  assert.equal(r.daysFromRefusedToIssued, 21); // 9/15 → 10/5 含首尾
  assert.equal(r.daysFromStartToIssued, 21);
  assert.match(r.text, /从 Refused 到 Issued：21 天/);
  assert.match(r.markdown, /从 Refused 到 Issued：\*\*21 天\*\*/);
  assert.match(r.markdown, /2026-09-15：Refused/);
});

test('buildTimingReport：尚未 Issued 时给出当前天数', () => {
  let t = initTracking({ today: '2026-11-30' });
  t = recordObservation(t, { status: 'Refused', date: '2026-11-30' });
  t = detectMilestones(t, { refusedStatuses: ['Refused'], issuedStatuses: ['Issued'] });
  const r = buildTimingReport(t, { label: 'BEIJING / NIV', now: new Date('2026-12-09T10:00:00+08:00'), tz: TZ });
  assert.equal(r.daysFromStartToIssued, null);
  assert.equal(r.currentDay, 10);
  assert.match(r.text, /从开始计时至今：10 天（尚未 Issued）/);
});

test('formatTimingLine 输出第 N 天与当前状态', () => {
  let t = initTracking({ today: '2026-11-30' });
  t = recordObservation(t, { status: 'Refused', date: '2026-11-30' });
  t = detectMilestones(t, { refusedStatuses: ['Refused'], issuedStatuses: ['Issued'] });
  const line = formatTimingLine(t, { now: new Date('2026-12-09T10:00:00+08:00'), tz: TZ });
  assert.match(line, /第 10 天/);
  assert.match(line, /当前状态 Refused/);
});
