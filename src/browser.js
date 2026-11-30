// 跨平台浏览器启动：Windows / macOS / Linux / Docker。
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { ensureDir } from './util.js';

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
  ];
  if (headless) args.push(`--window-size=${cfg.browser.viewportWidth},${cfg.browser.viewportHeight}`);
  else args.push('--start-maximized');

  if (cfg.browser.noSandbox || env.VISA_NO_SANDBOX === '1') {
    args.push('--no-sandbox', '--disable-setuid-sandbox');
  }
  if (platform === 'linux' && (cfg.browser.disableDevShm || env.VISA_DISABLE_DEV_SHM === '1')) {
    args.push('--disable-dev-shm-usage');
  }

  const options = {
    headless,
    args,
    viewport: headless ? { width: cfg.browser.viewportWidth, height: cfg.browser.viewportHeight } : null,
    locale: 'en-US',
    timeout: cfg.browser.timeoutMs,
  };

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

/** 启动带持久化用户目录的浏览器（Cloudflare cookie 会留存，二次运行免校验）。 */
export async function launchBrowser(cfg, log) {
  ensureDir(cfg.browser.userDataDir);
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
  return { context, page };
}

export async function closeBrowser(context, cfg, log) {
  if (cfg.browser.keepOpen) {
    log.info('已保留浏览器窗口（--keep-open）');
    return;
  }
  await context.close().catch(() => {});
}
