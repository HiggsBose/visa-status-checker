// 通知渠道：飞书 / 飞书 CLI / Telegram / ntfy / 邮件 / 通用 webhook / Bark / 控制台。
//
// 所有 HTTP 渠道都用全局 fetch，无需额外依赖；邮件走可选依赖 nodemailer；
// lark-cli 渠道通过子进程调用本机飞书 CLI（免建群机器人 webhook）。
import { spawn } from 'node:child_process';
import { nowLocal } from './util.js';

export const CHANNEL_TYPES = ['feishu', 'lark-cli', 'telegram', 'ntfy', 'email', 'webhook', 'bark', 'console'];

export function formatStatusText({ caseMasked, fields = {}, changes = [], at = nowLocal(), url = '' }) {
  const lines = [`Application ID: ${caseMasked || '(已脱敏)'}`];
  for (const key of ['Status', 'StatusDetails', 'Case Last Updated']) {
    if (fields[key]) lines.push(`${key}: ${fields[key]}`);
  }
  if (changes.length) {
    lines.push('', '变化：');
    for (const c of changes) lines.push(`  ${c.key}: ${c.from} → ${c.to}`);
  }
  lines.push('', `检查时间：${at}`);
  if (url) lines.push(`查询页：${url}`);
  return lines.join('\n');
}

const STATUS_TITLES = {
  initial: '[美签初始状态]',
  changed: '[美签状态变更]',
  reminder: '[美签状态提醒]',
  baseline: '[美签状态基线]',
};

/**
 * 状态类通知统一构造。
 * kind: initial（首次完整状态）| changed（发生变更）| reminder（变更后的二次提醒）| baseline（基线，默认不发）
 */
export function buildStatusPayload({ kind = 'baseline', label, caseMasked, fields, changes = [], url, at }) {
  const prefix = STATUS_TITLES[kind] || STATUS_TITLES.baseline;
  return {
    title: `${prefix} ${label}`,
    text: formatStatusText({ caseMasked, fields, changes, at, url }),
    fields: fields || {},
    changes,
    caseMasked: caseMasked || '',
    url: url || '',
    timestamp: new Date().toISOString(),
  };
}

/** 每日总结正文：今天查询了多少次、状态分布如何。 */
export function formatDailySummary({ stats = {}, at = nowLocal() }) {
  const lines = [`日期：${stats.date || '(未知)'}`];
  lines.push(`今日查询：${stats.runs || 0} 次${stats.failures ? `（失败 ${stats.failures} 次）` : ''}`);
  const entries = Object.entries(stats.statusCounts || {}).sort((a, b) => b[1] - a[1]);
  if (entries.length) {
    lines.push('状态分布：');
    for (const [status, count] of entries) lines.push(`  ${status} × ${count}`);
  } else {
    lines.push('状态分布：（今日未获取到状态）');
  }
  if (stats.lastFailureReason) lines.push(`最近失败原因：${stats.lastFailureReason}`);
  if (stats.lastStatus) lines.push(`最后一次状态：${stats.lastStatus}`);
  if (stats.firstAt) lines.push(`首次查询：${stats.firstAt}`);
  if (stats.lastAt) lines.push(`最后查询：${stats.lastAt}`);
  lines.push('', `生成时间：${at}`);
  return lines.join('\n');
}

export function buildDailySummaryPayload({ label, stats, at = nowLocal() }) {
  return {
    title: `[美签每日总结] ${label}`,
    text: formatDailySummary({ stats, at }),
    fields: {},
    changes: [],
    caseMasked: '',
    url: '',
    timestamp: new Date().toISOString(),
  };
}

/** 计时里程碑（首次 Issued）通知。 */
export function buildTimingPayload({ label, report, caseMasked = '' }) {
  const days = report.daysFromStartToIssued ?? report.currentDay;
  const title = `[美签计时] ${label}：${report.daysFromRefusedToIssued !== null
    ? `Refused→Issued ${report.daysFromRefusedToIssued} 天`
    : `已 Issued（第 ${days} 天）`}`;
  return {
    title,
    text: report.text,
    fields: { Status: report.status },
    changes: [],
    caseMasked,
    url: '',
    timestamp: new Date().toISOString(),
  };
}

export function buildFailurePayload({ label, caseMasked, message, url, at }) {
  return {
    title: `[美签查询失败] ${label}`,
    text: [
      `Application ID: ${caseMasked || '(已脱敏)'}`,
      `失败原因：${message}`,
      '',
      `检查时间：${at || nowLocal()}`,
      url ? `查询页：${url}` : '',
    ].filter(Boolean).join('\n'),
    fields: {},
    changes: [],
    caseMasked: caseMasked || '',
    url: url || '',
    timestamp: new Date().toISOString(),
  };
}

// ---- 各渠道的请求体构造（纯函数，便于单测） ----

export function buildFeishuBody(payload) {
  return { msg_type: 'text', content: { text: `${payload.title}\n\n${payload.text}` } };
}

export function buildTelegramBody(payload, chatId) {
  return { chat_id: chatId, text: `${payload.title}\n\n${payload.text}`, disable_web_page_preview: true };
}

export function buildNtfyRequest(payload, baseUrl, topic) {
  const base = String(baseUrl || 'https://ntfy.sh').replace(/\/+$/, '');
  return {
    url: `${base}/${encodeURIComponent(topic)}`,
    // 标题里可能有中文，HTTP header 不能承载非 ASCII，故标题并入正文首行
    body: `${payload.title}\n\n${payload.text}`,
    headers: { 'content-type': 'text/plain; charset=utf-8', Tags: 'us,visa' },
  };
}

export function buildBarkUrl(baseUrl, payload) {
  const base = String(baseUrl || 'https://api.day.app').replace(/\/+$/, '');
  return `${base}/${encodeURIComponent(payload.title)}/${encodeURIComponent(payload.text)}`;
}

/**
 * 构造 lark-cli 发消息参数（纯函数，便于单测）。
 * 例：lark-cli im +messages-send --as bot --user-id ou_xxx --text "..."
 */
export function buildLarkCliArgs({ identity = 'bot', userId, chatId, text }) {
  if (!chatId && !userId) throw new Error('lark-cli 通知需要配置 userId（open_id）或 chatId');
  const args = ['im', '+messages-send', '--as', identity === 'user' ? 'user' : 'bot'];
  if (chatId) args.push('--chat-id', chatId);
  else args.push('--user-id', userId);
  args.push('--text', text);
  return args;
}

function runProcess(exe, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(exe, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      return reject(new Error(`无法启动 ${exe}：${e.message}`));
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* 进程可能已退出 */ }
      finish(reject, new Error(`lark-cli 执行超时（${timeoutMs}ms）`));
    }, timeoutMs);

    child.stdout.on('data', (d) => { stdout += d.toString('utf8'); });
    child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
    child.on('error', (e) => finish(reject, new Error(`无法启动 ${exe}：${e.message}`)));
    child.on('close', (code) => {
      if (code === 0) finish(resolve, stdout);
      else finish(reject, new Error(`lark-cli 退出码 ${code}：${(stderr || stdout).slice(-300)}`));
    });
  });
}

async function sendLarkCli(ch, payload, cfg) {
  const exe = ch.executable || process.env.LARK_CLI || 'lark-cli';
  const text = `${payload.title}\n\n${payload.text}`;
  const args = buildLarkCliArgs({ identity: ch.identity, userId: ch.userId, chatId: ch.chatId, text });
  const stdout = await runProcess(exe, args, cfg.notify.timeoutMs);
  // lark-cli 成功信封是 {"ok": true}；失败时退出码非 0 已在上面抛错
  try {
    const j = JSON.parse(stdout);
    if (j.ok === false) throw new Error(`lark-cli 返回失败：${JSON.stringify(j).slice(0, 300)}`);
  } catch (e) {
    if (e instanceof SyntaxError) return; // 非 JSON 但退出码 0，视为成功
    throw e;
  }
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
  return text;
}

async function sendFeishu(ch, payload, cfg) {
  const body = buildFeishuBody(payload);
  const text = await fetchWithTimeout(ch.webhook, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }, cfg.notify.timeoutMs);
  // 飞书成功返回 {"code":0} / {"StatusCode":0}
  try {
    const j = JSON.parse(text);
    if (j.code !== undefined && j.code !== 0) throw new Error(`飞书返回 code=${j.code}: ${j.msg || ''}`);
    if (j.StatusCode !== undefined && j.StatusCode !== 0) throw new Error(`飞书返回 StatusCode=${j.StatusCode}: ${j.StatusMessage || ''}`);
  } catch (e) {
    if (e instanceof SyntaxError) return; // 非 JSON 但 HTTP 2xx，视为成功
    throw e;
  }
}

async function sendTelegram(ch, payload, cfg) {
  const token = ch.token;
  const body = buildTelegramBody(payload, ch.chatId);
  const text = await fetchWithTimeout(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }, cfg.notify.timeoutMs);
  try {
    const j = JSON.parse(text);
    if (j.ok === false) throw new Error(`Telegram 返回错误：${j.description || text}`);
  } catch (e) {
    if (e instanceof SyntaxError) return;
    throw e;
  }
}

async function sendNtfy(ch, payload, cfg) {
  const req = buildNtfyRequest(payload, ch.url, ch.topic);
  await fetchWithTimeout(req.url, { method: 'POST', headers: req.headers, body: req.body }, cfg.notify.timeoutMs);
}

async function sendBark(ch, payload, cfg) {
  await fetchWithTimeout(buildBarkUrl(ch.url, payload), { method: 'GET' }, cfg.notify.timeoutMs);
}

async function sendWebhook(ch, payload, cfg) {
  await fetchWithTimeout(ch.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  }, cfg.notify.timeoutMs);
}

async function sendEmail(ch, payload, cfg) {
  let nodemailer;
  try {
    nodemailer = (await import('nodemailer')).default;
  } catch {
    throw new Error('邮件通知需要安装可选依赖：npm i nodemailer');
  }
  const { host, port = 465, secure = true, user, pass } = ch.smtp || {};
  const transport = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: user ? { user, pass: pass || '' } : undefined,
  });
  await transport.sendMail({
    from: ch.smtp?.from || user,
    to: ch.to,
    subject: payload.title,
    text: payload.text,
  });
}

async function sendConsole(ch, payload) {
  // 调试用：把通知正文打到 stdout
  console.log(`\n[通知预览] ${payload.title}\n${payload.text}\n`);
}

const SENDERS = {
  feishu: sendFeishu,
  'lark-cli': sendLarkCli,
  telegram: sendTelegram,
  ntfy: sendNtfy,
  bark: sendBark,
  webhook: sendWebhook,
  email: sendEmail,
  console: sendConsole,
};

export async function sendViaChannel(channel, payload, cfg) {
  const sender = SENDERS[channel.type];
  if (!sender) throw new Error(`未知通知渠道：${channel.type}`);
  await sender(channel, payload, cfg);
}

/** 向所有启用渠道发送通知；单渠道失败不影响其他渠道。 */
export async function notifyAll(cfg, payload, log) {
  const channels = (cfg.notify?.channels || []).filter((c) => c && c.enabled !== false);
  if (!channels.length) {
    log?.warn('未配置任何通知渠道（notify.channels），跳过通知');
    return [];
  }
  const results = [];
  for (const ch of channels) {
    try {
      await sendViaChannel(ch, payload, cfg);
      results.push({ channel: ch.type, ok: true });
      log?.info(`通知已发送：${ch.type}`);
    } catch (e) {
      results.push({ channel: ch.type, ok: false, error: e.message });
      log?.warn(`通知发送失败（${ch.type}）：${e.message}`);
    }
  }
  return results;
}

/** 发送一条测试通知，验证渠道配置是否正确。 */
export async function notifyTest(cfg, log) {
  const payload = {
    title: '[美签查询] 测试通知',
    text: '这是一条测试通知。如果你收到了，说明通知渠道配置正确。',
    fields: {},
    changes: [],
    caseMasked: '',
    url: '',
    timestamp: new Date().toISOString(),
  };
  return notifyAll(cfg, payload, log);
}
