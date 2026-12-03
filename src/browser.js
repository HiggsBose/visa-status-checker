// 跨平台浏览器启动：Windows / macOS / Linux / Docker / Windows 隐藏桌面。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import { ensureDir, sleep } from './util.js';

const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const WIN_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
];

const LINUX_CANDIDATES = [
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/snap/bin/chromium',
  '/opt/google/chrome/chrome',
];

export const PLATFORM_CHROME_CANDIDATES = {
  win32: WIN_CANDIDATES,
  darwin: [MAC_CHROME],
  linux: LINUX_CANDIDATES,
};

/**
 * 检测本机可用的 Chrome/Chromium 可执行文件。
 * 纯函数（可注入 exists / platform），便于单元测试。
 */
export function detectChromeExecutable({
  platform = process.platform,
  env = process.env,
  exists = (p) => { try { return !!p && fs.existsSync(p); } catch { return false; } },
  candidates = null,
} = {}) {
  if (env.CHROME_PATH && exists(env.CHROME_PATH)) return env.CHROME_PATH;
  const list = candidates || PLATFORM_CHROME_CANDIDATES[platform] || [];
  return list.find((p) => exists(p)) || null;
}

/** 组装 playwright launchPersistentContext 的选项（纯函数，便于测试）。 */
export function buildLaunchOptions(cfg, { platform = process.platform, env = process.env, detect = () => detectChromeExecutable({ platform, env }) } = {}) {
  const headless = !!cfg.browser.headless;
  const args = [
    '--disable-blink-features=AutomationControlled',
    '--no-first-run',
    '--no-default-browser-check',
    `--window-size=${cfg.browser.viewportWidth},${cfg.browser.viewportHeight}`,
  ];
  if (headless) args.push(`--window-size=${cfg.browser.viewportWidth},${cfg.browser.viewportHeight}`);

  if (cfg.browser.noSandbox || env.VISA_NO_SANDBOX === '1') {
    args.push('--no-sandbox', '--disable-setuid-sandbox');
  }
  if (platform === 'linux' && (cfg.browser.disableDevShm || env.VISA_DISABLE_DEV_SHM === '1')) {
    args.push('--disable-dev-shm-usage');
  }
  // 自定义启动参数（例如把窗口移到屏幕外：--window-position=-2400,-1400）
  for (const extra of cfg.browser.extraArgs || []) {
    if (extra) args.push(String(extra));
  }

  const options = {
    headless,
    args,
    viewport: headless ? { width: cfg.browser.viewportWidth, height: cfg.browser.viewportHeight } : null,
    locale: 'en-US',
    timeout: cfg.browser.timeoutMs,
  };

  // 走系统代理（例如 127.0.0.1:7897 的 Clash），与日常 Chrome 保持同一出口 IP
  if (cfg.browser.proxy) {
    options.proxy = { server: String(cfg.browser.proxy) };
  }

  if (cfg.browser.executablePath) {
    options.executablePath = cfg.browser.executablePath;
  } else if (cfg.browser.channel) {
    options.channel = cfg.browser.channel;
  } else {
    const detected = detect();
    if (detected) options.executablePath = detected;
    else options.channel = 'chrome';
  }
  return options;
}

export function friendlyLaunchError(error, cfg) {
  const msg = String(error?.message || error);
  if (/Executable doesn't exist|Failed to launch|ENOENT|not found/i.test(msg)) {
    return [
      '未找到可用的 Chrome/Chromium，浏览器启动失败。',
      `  当前配置：channel=${cfg.browser.channel || '(自动)'}, executablePath=${cfg.browser.executablePath || '(自动)'}`,
      '  解决方式：',
      '    Windows/macOS：安装 Google Chrome 即可',
      '    Linux：sudo apt install chromium，或设置 CHROME_PATH=/usr/bin/chromium',
      '    Docker：使用仓库自带镜像（已内置 chromium）',
      `  原始错误：${msg}`,
    ].join('\n');
  }
  return msg;
}

const HIDDEN_LAUNCHER = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'hidden-desktop-launch.ps1',
);

async function cdpVersion(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(2000) });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function tryConnectCdp(port) {
  try {
    return await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 5000 });
  } catch {
    return null;
  }
}

/** 启动隐藏桌面上的 Chrome（Windows），并通过 CDP 连接。 */
async function launchHiddenDesktop(cfg, log) {
  if (process.platform !== 'win32') throw new Error('browser.hiddenDesktop 仅支持 Windows');
  const exe = cfg.browser.executablePath || detectChromeExecutable();
  if (!exe) throw new Error('browser.hiddenDesktop 需要本机安装 Chrome（或配置 browser.executablePath）');
  const port = Number(cfg.browser.hiddenDesktopPort) || 19222;

  // 端口上已有可复用的 Chrome（例如上次异常退出）时直接复用
  if (await cdpVersion(port)) {
    const browser = await tryConnectCdp(port);
    if (browser) {
      const context = browser.contexts()[0];
      const page = context.pages()[0] || (await context.newPage());
      context.setDefaultTimeout(cfg.browser.timeoutMs);
      log.info(`复用已运行的隐藏桌面 Chrome（端口 ${port}）`);
      return { context, page, chromePid: null, hiddenDesktop: true };
    }
  }

  // 清理上次异常退出/重启后残留的 Chrome，避免调试端口被占用
  killProjectChrome(cfg.browser.userDataDir);
  await sleep(500);

  const child = spawn('powershell', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', HIDDEN_LAUNCHER,
    '-ChromePath', exe,
    '-UserDataDir', cfg.browser.userDataDir,
    '-Port', String(port),
    ...(cfg.browser.proxy ? ['-ProxyServer', String(cfg.browser.proxy)] : []),
    '-Url', 'about:blank',
  ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });

  let stdout = '';
  let stderr = '';
  const closed = new Promise((resolve) => child.on('close', resolve));
  child.stdout.on('data', (d) => { stdout += d.toString('utf8'); });
  child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });

  const started = Date.now();
  let info = null;
  while (Date.now() - started < 30000) {
    const line = stdout.split(/\r?\n/).find((l) => l.trim().startsWith('{'));
    if (line) {
      try { info = JSON.parse(line.trim()); } catch { /* 继续等 */ }
      if (info) break;
    }
    await sleep(200);
  }
  if (!info) {
    throw new Error(`隐藏桌面启动失败：${(stderr || stdout).slice(-400) || '无输出'}`);
  }

  // 等 CDP 就绪
  let version = null;
  for (let i = 0; i < 60; i++) {
    version = await cdpVersion(port);
    if (version) break;
    await sleep(500);
  }
  if (!version) {
    throw new Error(`隐藏桌面 Chrome 的调试端口 ${port} 未就绪`);
  }

  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const context = browser.contexts()[0];
  const page = context.pages()[0] || (await context.newPage());
  context.setDefaultTimeout(cfg.browser.timeoutMs);
  log.info(`浏览器已启动（隐藏桌面，pid=${info.pid}，端口 ${port}）`);
  return { context, page, chromePid: info.pid, hiddenDesktop: true };
}

/** 杀掉使用指定 profile 的残留 Chrome（异常退出/重启后可能占用调试端口）。 */
export function killProjectChrome(userDataDir) {
  try {
    const dir = String(userDataDir || '').replace(/'/g, "''");
    const script = `Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${dir}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
    spawn('powershell', ['-NoProfile', '-Command', script], { windowsHide: true, stdio: 'ignore' });
  } catch { /* 忽略清理失败 */ }
}

/** 启动带持久化用户目录的浏览器（Cloudflare cookie 会留存，二次运行免校验）。 */
export async function launchBrowser(cfg, log) {
  ensureDir(cfg.browser.userDataDir);
  if (cfg.browser.hiddenDesktop) {
    return launchHiddenDesktop(cfg, log);
  }
  const options = buildLaunchOptions(cfg);
  let context;
  try {
    context = await chromium.launchPersistentContext(cfg.browser.userDataDir, options);
  } catch (e) {
    throw new Error(friendlyLaunchError(e, cfg));
  }
  context.setDefaultTimeout(cfg.browser.timeoutMs);
  const page = context.pages()[0] || (await context.newPage());
  const how = options.executablePath ? `executablePath=${options.executablePath}` : `channel=${options.channel}`;
  log.info(`浏览器已启动（${how}，headless=${!!cfg.browser.headless}）`);
  return { context, page, chromePid: null, hiddenDesktop: false };
}

export async function closeBrowser(handle, cfg, log) {
  if (cfg.browser.keepOpen) {
    log.info('已保留浏览器窗口（--keep-open）');
    return;
  }
  const { context, chromePid } = handle || {};
  if (chromePid) {
    try {
      spawn('taskkill', ['/pid', String(chromePid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    } catch { /* 忽略 */ }
  }
  await context?.close().catch(() => {});
}
