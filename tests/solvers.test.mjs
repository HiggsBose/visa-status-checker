import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSolverOrder } from '../src/solvers.js';

test('auto + 非 TTY：不包含 manual（避免后台进程卡在 stdin）', () => {
  assert.deepEqual(buildSolverOrder({ captcha: { solver: 'auto' } }, { isTTY: false }), ['dsh', 'api']);
});

test('auto + TTY：包含 manual 作为兜底', () => {
  assert.deepEqual(buildSolverOrder({ captcha: { solver: 'auto' } }, { isTTY: true }), ['dsh', 'api', 'manual']);
});

test('显式配置保持原样', () => {
  assert.deepEqual(buildSolverOrder({ captcha: { solver: 'api' } }), ['api']);
  assert.deepEqual(buildSolverOrder({ captcha: { solver: 'manual' } }), ['manual']);
});
