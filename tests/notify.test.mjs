import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFeishuBody, buildTelegramBody, buildNtfyRequest, buildBarkUrl,
  buildStatusPayload, buildFailurePayload, formatStatusText, buildLarkCliArgs,
  buildSummaryPayload, buildTimingPayload,
} from '../src/notify.js';

const payload = {
  title: '[美签状态变更] CHINA, BEIJING / NIV',
  text: 'Application ID: AA******EF\nStatus: Issued',
  fields: { Status: 'Issued' },
  changes: [{ key: 'Status', from: 'Ready', to: 'Issued' }],
  caseMasked: 'AA******EF',
  url: 'https://ceac.state.gov/CEACStatTracker/Status.aspx',
  timestamp: '2026-01-01T00:00:00.000Z',
};

test('飞书请求体是 text 消息', () => {
  const body = buildFeishuBody(payload);
  assert.equal(body.msg_type, 'text');
  assert.match(body.content.text, /美签状态变更/);
  assert.match(body.content.text, /Issued/);
});

test('Telegram 请求体包含 chat_id 与正文', () => {
  const body = buildTelegramBody(payload, '123456');
  assert.equal(body.chat_id, '123456');
  assert.match(body.text, /美签状态变更/);
  assert.equal(body.disable_web_page_preview, true);
});

test('ntfy 把中文标题放进正文（HTTP header 不能放中文）', () => {
  const req = buildNtfyRequest(payload, 'https://ntfy.sh/', 'my-topic 中文');
  assert.equal(req.url, 'https://ntfy.sh/my-topic%20%E4%B8%AD%E6%96%87');
  assert.ok(req.body.startsWith(payload.title));
  for (const value of Object.values(req.headers)) {
    assert.ok(/^[\x20-\x7e]*$/.test(value), `header 含非 ASCII：${value}`);
  }
});

test('Bark URL 对中文做编码', () => {
  const url = buildBarkUrl('https://api.day.app', payload);
  assert.ok(url.startsWith('https://api.day.app/'));
  assert.ok(url.includes('%'));
});

test('状态变更正文包含变化明细与检查时间', () => {
  const text = formatStatusText({
    caseMasked: 'AA******EF',
    fields: { Status: 'Issued', 'Case Last Updated': '02-Jan-2025' },
    changes: [{ key: 'Status', from: 'Ready', to: 'Issued' }],
    at: '2026-01-01 10:00:00',
  });
  assert.match(text, /Application ID: AA\*\*\*\*\*\*EF/);
  assert.match(text, /Status: Issued/);
  assert.match(text, /Ready → Issued/);
  assert.match(text, /检查时间：2026-01-01 10:00:00/);
});

test('变更/基线标题区分正确', () => {
  const changed = buildStatusPayload({ kind: 'changed', label: 'BEIJING / NIV', caseMasked: 'AA******EF', fields: { Status: 'Issued' }, changes: [{ key: 'Status', from: 'Ready', to: 'Issued' }] });
  const baseline = buildStatusPayload({ kind: 'baseline', label: 'BEIJING / NIV', caseMasked: 'AA******EF', fields: { Status: 'Issued' }, changes: [] });
  assert.match(changed.title, /变更/);
  assert.match(baseline.title, /基线/);
});

test('状态通知标题按 kind 区分（初始/变更/提醒）', () => {
  const base = { label: 'BEIJING / NIV', caseMasked: 'AA******EF', fields: { Status: 'Issued' } };
  assert.match(buildStatusPayload({ ...base, kind: 'initial' }).title, /初始状态/);
  assert.match(buildStatusPayload({ ...base, kind: 'changed', changes: [{ key: 'Status', from: 'Ready', to: 'Issued' }] }).title, /变更/);
  assert.match(buildStatusPayload({ ...base, kind: 'reminder', changes: [] }).title, /提醒/);
});

test('区间总结正文包含统计区间、查询次数与状态分布', () => {
  const stats = {
    periodStart: '2026-11-30T14:00:00.000Z', runs: 6, failures: 1,
    statusCounts: { Issued: 4, Refused: 2 }, lastStatus: 'Issued',
  };
  const p = buildSummaryPayload({
    label: 'BEIJING / NIV', stats,
    periodText: '2026-11-30 22:00 → 2026-12-01 10:30',
    at: '2026-12-01 10:30:00',
  });
  assert.match(p.title, /总结/);
  assert.match(p.text, /统计区间：2026-11-30 22:00 → 2026-12-01 10:30/);
  assert.match(p.text, /查询次数：6 次（失败 1 次）/);
  assert.match(p.text, /Issued × 4/);
  assert.match(p.text, /Refused × 2/);
  assert.match(p.text, /最后一次状态：Issued/);
});

test('区间总结：无数据时给出明确提示', () => {
  const p = buildSummaryPayload({ label: 'BEIJING / NIV', stats: { periodStart: 'x', runs: 0, statusCounts: {} } });
  assert.match(p.text, /查询次数：0 次/);
  assert.match(p.text, /本区间未获取到状态/);
});

test('区间总结：包含最近失败原因', () => {
  const stats = {
    runs: 2, failures: 1, statusCounts: {},
    lastFailureReason: 'Cloudflare 封禁了当前 IP（403 拦截页）',
  };
  const p = buildSummaryPayload({ label: 'BEIJING / NIV', stats });
  assert.match(p.text, /最近失败原因：Cloudflare 封禁了当前 IP/);
});

test('计时通知标题包含 Refused→Issued 天数且脱敏案号', () => {
  const report = {
    text: '开始计时：2026-09-15（面签日期（手动配置））',
    status: 'Issued',
    daysFromStartToIssued: 21,
    daysFromRefusedToIssued: 21,
    currentDay: 21,
  };
  const p = buildTimingPayload({ label: 'BEIJING / NIV', report, caseMasked: 'AA******01' });
  assert.match(p.title, /Refused→Issued 21 天/);
  assert.equal(p.caseMasked, 'AA******01');
  assert.match(p.text, /面签日期/);
});

test('失败通知包含原因与脱敏案号', () => {
  const p = buildFailurePayload({ label: 'BEIJING / NIV', caseMasked: 'AA******EF', message: '验证码多次被拒' });
  assert.match(p.title, /失败/);
  assert.match(p.text, /验证码多次被拒/);
  assert.match(p.text, /AA\*\*\*\*\*\*EF/);
});

test('lark-cli 参数：默认 bot 身份 + 私聊 open_id', () => {
  const args = buildLarkCliArgs({ userId: 'ou_xxx', text: 'hi' });
  assert.deepEqual(args, ['im', '+messages-send', '--as', 'bot', '--user-id', 'ou_xxx', '--text', 'hi']);
});

test('lark-cli 参数：chatId 优先、可切换 user 身份', () => {
  const args = buildLarkCliArgs({ identity: 'user', chatId: 'oc_xxx', userId: 'ou_xxx', text: 'hi' });
  assert.deepEqual(args, ['im', '+messages-send', '--as', 'user', '--chat-id', 'oc_xxx', '--text', 'hi']);
});

test('lark-cli 参数：缺少接收方时报错', () => {
  assert.throws(() => buildLarkCliArgs({ text: 'hi' }), /userId/);
});
