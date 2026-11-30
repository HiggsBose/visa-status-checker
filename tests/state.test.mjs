import test from 'node:test';
import assert from 'node:assert/strict';
import {
  caseKey, normalizeFieldValue, pickStatusFields, computeStatusChange,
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
