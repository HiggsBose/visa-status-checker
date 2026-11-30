// 通用工具：日志、随机延迟、脱敏、环境变量、.env 加载。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 在 [min, max] 区间取随机整数。 */
export const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

/** 拟人化停顿：基础时长 + 随机抖动。 */
export const humanPause = async (base = 320, spread = 380) => sleep(rand(base, base + spread));

const ANSI_RE = /\u001b\[[0-9;]*[A-Za-z]/g;
export const stripAnsi = (s) => String(s ?? '').replace(ANSI_RE, '');

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function timestampForDir(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** 本地时间字符串，用于通知正文。 */
export function nowLocal() {
  try {
    return new Date().toLocaleString('zh-CN', { hour12: false });
  } catch {
    return new Date().toISOString();
  }
}

export function sha256Hex(input) {
  return crypto.createHash('sha256').update(String(input)).digest('hex');
}

/** 敏感信息脱敏：只保留首尾少量字符。 */
export function maskSecret(v) {
  const s = String(v ?? '');
  if (s.length <= 6) return '***';
  return `${s.slice(0, 3)}***${s.slice(-2)}`;
}

/** 案号脱敏：AA00XXXXXX → AA******XX */
export function maskCaseNumber(v) {
  const s = String(v ?? '');
  if (s.length <= 4) return '****';
  return `${s.slice(0, 2)}${'*'.repeat(Math.max(0, s.length - 4))}${s.slice(-2)}`;
}

/** 从 yaml 风格文本中读取 `key: value`（只取第一处匹配）。 */
export function readYamlScalar(text, key) {
  const re = new RegExp(`^\\s*${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:\\s*"?([^"\\r\\n]+)"?\\s*$`, 'm');
  const m = String(text ?? '').match(re);
  return m ? m[1].trim() : null;
}

/**
 * 读取 .env 文件到 process.env（不覆盖已有变量）。
 * 支持 KEY=VALUE、KEY="VALUE"、# 注释与空行。
 */
export function loadDotEnv(file = path.join(process.cwd(), '.env')) {
  if (!fs.existsSync(file)) return {};
  const loaded = {};
  for (const rawLine of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let value = m[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    value = value.replace(/\\n/g, '\n');
    loaded[m[1]] = value;
    if (!(m[1] in process.env)) process.env[m[1]] = value;
  }
  return loaded;
}

/** 递归把字符串里的 ${ENV_VAR} 替换为环境变量值。 */
export function expandEnv(value) {
  if (typeof value === 'string') {
    return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, name) => process.env[name] ?? '');
  }
  if (Array.isArray(value)) return value.map(expandEnv);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = expandEnv(v);
    return out;
  }
  return value;
}

export class Logger {
  constructor(file, { console = true } = {}) {
    this.file = file;
    this.console = console;
    if (file) ensureDir(path.dirname(file));
  }

  _write(level, msg) {
    const line = `[${new Date().toISOString()}] ${level} ${msg}`;
    if (this.file) {
      try { fs.appendFileSync(this.file, line + '\n'); } catch { /* 日志写失败不影响主流程 */ }
    }
    if (!this.console) return;
    // --json 模式下把日志全部走 stderr，保证 stdout 只有 JSON
    const stream = (level === 'ERROR' || process.env.VISA_JSON === '1') ? process.stderr : process.stdout;
    stream.write(line + '\n');
  }

  info(msg) { this._write('INFO ', msg); }
  warn(msg) { this._write('WARN ', msg); }
  error(msg) { this._write('ERROR', msg); }
  debug(msg) { if (process.env.VISA_DEBUG) this._write('DEBUG', msg); }
  section(msg) { this._write('INFO ', `—— ${msg} ——`); }
}

/** 把一条日志同时写到多个 logger（例如控制台 + 每轮 run.log）。 */
export function teeLogger(...loggers) {
  const call = (name) => (...args) => {
    for (const l of loggers) l?.[name]?.(...args);
  };
  return {
    info: call('info'),
    warn: call('warn'),
    error: call('error'),
    debug: call('debug'),
    section: call('section'),
  };
}
