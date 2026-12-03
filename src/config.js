// 配置：默认值 + config.json + .env + 环境变量覆盖 + 校验。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expandEnv, loadDotEnv } from './util.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const DEFAULT_CONFIG = {
  // ---- 查询对象 ----
  visaType: 'NIV', // NIV = 非移民签证；IV = 移民签证
  location: '',    // NIV 必填：面签地点，需与 CEAC 下拉框文本一致，如 "CHINA, BEIJING"
  caseNumber: '',  // NIV: Application ID（AA 开头）；IV: Case Number（如 MTL1999626025）
  passportNumber: '', // NIV 必填
  surname: '',     // NIV 必填：姓氏前 5 个字母

  // ---- 浏览器 ----
  browser: {
    headless: false,
    channel: '',            // 留空自动探测；可填 chrome / msedge
    executablePath: '',     // 指定 Chrome/Chromium 路径（Linux/Docker 常用）
    userDataDir: '.chrome-profile',
    timeoutMs: 60000,
    viewportWidth: 1440,
    viewportHeight: 900,
    keepOpen: false,
    noSandbox: false,       // Docker/root 环境设为 true（或 VISA_NO_SANDBOX=1）
    disableDevShm: false,   // Docker 内建议 true（或 VISA_DISABLE_DEV_SHM=1）
    // 浏览器代理，例如 "http://127.0.0.1:7897"。留空 = 使用 Chrome 默认网络设置。
    // 注意：Playwright 启动的 Chrome 默认可能直连，若需要和日常 Chrome 同一出口 IP 请显式填写。
    proxy: '',
    // 追加的 Chrome 启动参数，例如把窗口移到屏幕外实现"无感"后台运行：
    // ["--window-position=-2400,-1400"]
    extraArgs: [],
    // 仅 Windows：在隐藏桌面上运行有头 Chrome（窗口不显示，但仍是真实有头浏览器）
    hiddenDesktop: false,
    hiddenDesktopPort: 19222,
  },

  // ---- 验证码识别 ----
  captcha: {
    // auto: dsh → api → manual（dsh 不存在时自动跳过）
    solver: 'auto',
    maxAttempts: 8,
    minLength: 4,
    maxLength: 6,
    dsh: {
      command: '',
      profile: 'headless',
      patchFile: 'dsh-headless.yml',
      timeoutMs: 120000,
    },
    api: {
      // type: auto | anthropic | openai
      type: 'auto',
      baseURL: '',              // 留空时自动读取本机 DSH 桌面端配置
      model: '',                // 留空时自动读取
      apiKeyEnv: 'VISION_API_KEY',
      maxTokens: 128,
      timeoutMs: 30000,
    },
  },

  // ---- 人机验证（Cloudflare） ----
  humanVerification: {
    autoWaitMs: 25000,
    clickAttempts: 3,
    allowManual: true,
    manualWaitMs: 180000,
    dshAssist: false,
  },

  // ---- 定时监控 ----
  monitor: {
    intervalMinutes: 60,         // 基础间隔（分钟）
    jitterMinutes: 5,            // 随机抖动 ±（分钟）
    minIntervalMinutes: 30,      // 下限，避免对站点造成压力
    maxRuns: 0,                  // 0 = 一直运行
    notifyOnFirstRun: true,      // 第一次查询发送完整状态
    notifyOnFailure: false,      // 连续失败是否通知
    failureNotifyEvery: 3,       // 连续失败 N 次后通知一次
    changeReminderMinutes: 5,    // 变更通知后，隔多久再提醒一次（0 = 不提醒）
    summaryTimes: ['10:30', '22:00'], // 每天发送区间总结的时间点（可多个）
    timeZone: 'Asia/Shanghai',
    // 启动冷却：启动后先等 N 分钟再查询（用于等 Cloudflare 封禁解除）
    startupDelayMinutes: 0,
    // 检测到 Cloudflare IP 封禁时，按 2^n 退避，最长 N 分钟
    blockBackoffMaxMinutes: 360,
    // 单轮查询硬超时（分钟），防止某轮卡死导致监控停摆
    runTimeoutMinutes: 10,
    statusFields: ['Status', 'StatusDetails', 'Case Last Updated'],
    stateFile: 'data/state.json',
    // 区间统计：每次总结后重置，下一次总结统计"上次通知 → 本次通知"
    summaryStatsFile: 'data/summary-stats.json',
  },

  // ---- 计时（Refused → Issued 天数） ----
  tracking: {
    enabled: true,
    file: 'data/tracking.json',
    reportFile: 'data/tracking-report.md',
    // 手动配置面签日期（YYYY-MM-DD）。留空 = 以程序首次运行当天为第 1 天
    interviewDate: '',
    refusedStatuses: ['Refused'],
    issuedStatuses: ['Issued'],
  },

  // ---- 通知 ----
  notify: {
    timeoutMs: 15000,
    // channels: [{ type, enabled, ... }]，支持 feishu / lark-cli / telegram / ntfy / email / webhook / bark / console
    channels: [],
  },

  // ---- 输出 ----
  output: {
    dir: 'out',
    screenshots: true,
    saveHtml: true,
    retentionDays: 7,            // 自动清理 N 天前的运行目录（0 = 不清理）
  },
};

function deepMerge(base, override) {
  if (Array.isArray(base) || Array.isArray(override)) return override ?? base;
  if (typeof base !== 'object' || base === null) return override ?? base;
  if (typeof override !== 'object' || override === null) return base;
  const out = { ...base };
  for (const [k, v] of Object.entries(override)) {
    out[k] = k in base ? deepMerge(base[k], v) : v;
  }
  return out;
}

/** 把配置里的相对路径解析为相对项目根目录的绝对路径。 */
export function resolveConfigPaths(cfg) {
  const fix = (p) => (p && !path.isAbsolute(p) ? path.join(ROOT, p) : p);
  cfg.browser.userDataDir = fix(cfg.browser.userDataDir);
  cfg.output.dir = fix(cfg.output.dir);
  cfg.monitor.stateFile = fix(cfg.monitor.stateFile);
  if (cfg.monitor.summaryStatsFile) cfg.monitor.summaryStatsFile = fix(cfg.monitor.summaryStatsFile);
  if (cfg.tracking?.file) cfg.tracking.file = fix(cfg.tracking.file);
  if (cfg.tracking?.reportFile) cfg.tracking.reportFile = fix(cfg.tracking.reportFile);
  if (cfg.captcha?.dsh?.patchFile) cfg.captcha.dsh.patchFile = fix(cfg.captcha.dsh.patchFile);
  return cfg;
}

/** 允许通过环境变量覆盖查询对象（容器/CI 场景，避免把个人信息写进配置文件）。 */
export function applyEnvOverrides(cfg) {
  const mapping = {
    VISA_TYPE: 'visaType',
    VISA_LOCATION: 'location',
    VISA_CASE_NUMBER: 'caseNumber',
    VISA_PASSPORT: 'passportNumber',
    VISA_SURNAME: 'surname',
  };
  for (const [envKey, field] of Object.entries(mapping)) {
    const v = process.env[envKey];
    if (v) cfg[field] = v;
  }
  return cfg;
}

export function loadConfig({ configPath, overrides = {}, loadEnv = true, validate = true } = {}) {
  if (loadEnv) loadDotEnv(path.join(ROOT, '.env'));
  const file = configPath || path.join(ROOT, 'config.json');
  let fromFile = {};
  if (fs.existsSync(file)) {
    try {
      // 兼容 Windows 记事本保存的 UTF-8 BOM
      const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
      fromFile = JSON.parse(text);
    } catch (e) {
      throw new Error(`配置文件解析失败（${file}）：${e.message}`);
    }
  }
  const cfg = deepMerge(structuredClone(DEFAULT_CONFIG), fromFile);
  const merged = deepMerge(cfg, overrides);
  applyEnvOverrides(merged);
  const expanded = expandEnv(merged);
  if (validate) validateConfig(expanded, file);
  return resolveConfigPaths(expanded);
}

export function validateConfig(cfg, source = 'config') {
  const problems = [];
  const warnings = [];
  const visaType = String(cfg.visaType).toUpperCase();

  if (!['IV', 'NIV'].includes(visaType)) problems.push(`visaType 只能是 IV 或 NIV，当前为 ${cfg.visaType}`);
  if (!cfg.caseNumber) problems.push('缺少 caseNumber（Application ID / Case Number）');
  if (visaType === 'NIV') {
    if (!cfg.location) problems.push('NIV 查询必须提供 location（面签地点，如 "CHINA, BEIJING"）');
    if (!cfg.passportNumber) problems.push('NIV 查询必须提供 passportNumber（CEAC 会提示 "Passport Number is required."）');
    if (!cfg.surname) problems.push('NIV 查询必须提供 surname（姓氏前 5 个字母）');
  }
  if (cfg.captcha.solver === 'manual' && cfg.browser.headless) {
    problems.push('manual 验证码模式需要 headed 浏览器（browser.headless=false）');
  }

  const m = cfg.monitor || {};
  if (m.intervalMinutes < m.minIntervalMinutes) {
    problems.push(`monitor.intervalMinutes (${m.intervalMinutes}) 不能小于 minIntervalMinutes (${m.minIntervalMinutes})`);
  }
  if (m.jitterMinutes >= m.intervalMinutes) {
    warnings.push('monitor.jitterMinutes 过大，实际间隔可能接近 0，已自动收敛到 minIntervalMinutes');
  }
  const summaryTimes = Array.isArray(m.summaryTimes) ? m.summaryTimes : [];
  if (!summaryTimes.length) {
    problems.push('monitor.summaryTimes 至少需要一个时间点（如 ["10:30","22:00"]）');
  }
  for (const t of summaryTimes) {
    const stm = String(t || '').match(/^(\d{1,2}):(\d{2})$/);
    if (!stm || Number(stm[1]) > 23 || Number(stm[2]) > 59) {
      problems.push(`monitor.summaryTimes 中的 "${t}" 不是合法的 HH:MM`);
    }
  }
  if (Number(m.changeReminderMinutes) < 0) {
    problems.push('monitor.changeReminderMinutes 不能为负数');
  }

  const tracking = cfg.tracking || {};
  if (tracking.interviewDate && !/^\d{4}-\d{2}-\d{2}$/.test(String(tracking.interviewDate))) {
    problems.push('tracking.interviewDate 需为 YYYY-MM-DD 格式（留空则用程序首次运行当天）');
  }
  if (!Array.isArray(tracking.refusedStatuses) || !tracking.refusedStatuses.length) {
    problems.push('tracking.refusedStatuses 不能为空');
  }
  if (!Array.isArray(tracking.issuedStatuses) || !tracking.issuedStatuses.length) {
    problems.push('tracking.issuedStatuses 不能为空');
  }

  const channels = (cfg.notify?.channels || []).filter((c) => c && c.enabled !== false);
  for (const ch of channels) {
    const known = ['feishu', 'lark-cli', 'telegram', 'ntfy', 'email', 'webhook', 'bark', 'console'];
    if (!known.includes(ch.type)) problems.push(`未知的通知渠道类型：${ch.type}`);
    if (ch.type === 'feishu' && !ch.webhook) problems.push('feishu 通知需要配置 webhook');
    if (ch.type === 'lark-cli' && !ch.userId && !ch.chatId) problems.push('lark-cli 通知需要配置 userId（open_id）或 chatId');
    if (ch.type === 'telegram' && (!ch.token || !ch.chatId)) problems.push('telegram 通知需要 token 与 chatId');
    if (ch.type === 'ntfy' && !ch.topic) problems.push('ntfy 通知需要 topic');
    if (ch.type === 'webhook' && !ch.url) problems.push('webhook 通知需要 url');
    if (ch.type === 'email' && (!ch.to || !ch.smtp?.host)) problems.push('email 通知需要 to 与 smtp.host');
  }

  if (problems.length) {
    const lines = problems.map((p) => `  - ${p}`).join('\n');
    throw new Error(`配置有误（${source}）：\n${lines}`);
  }
  return { warnings };
}

/** 校验并把警告打印出来。 */
export function validateConfigOrWarn(cfg, source, log) {
  const { warnings } = validateConfig(cfg, source);
  for (const w of warnings) log?.warn(w);
}
