import test from 'node:test';
import assert from 'node:assert/strict';
import { detectChromeExecutable, buildLaunchOptions, PLATFORM_CHROME_CANDIDATES } from '../src/browser.js';
import { DEFAULT_CONFIG, validateConfig } from '../src/config.js';
import { inferApiType } from '../src/model-api.js';
import { expandEnv } from '../src/util.js';

const browserCfg = () => ({
  browser: {
    headless: false,
    channel: '',
    executablePath: '',
    timeoutMs: 60000,
    viewportWidth: 1440,
    viewportHeight: 900,
    noSandbox: false,
    disableDevShm: false,
  },
});

test('detectChromeExecutable 按候选顺序返回第一个存在的文件', () => {
  const exists = (p) => p === '/usr/bin/chromium-browser';
  const found = detectChromeExecutable({ platform: 'linux', env: {}, exists });
  assert.equal(found, '/usr/bin/chromium-browser');
});

test('CHROME_PATH 优先于候选列表', () => {
  const found = detectChromeExecutable({
    platform: 'linux',
    env: { CHROME_PATH: '/opt/my-chrome' },
    exists: (p) => p === '/opt/my-chrome' || p === '/usr/bin/chromium',
  });
  assert.equal(found, '/opt/my-chrome');
});

test('没有匹配时返回 null', () => {
  assert.equal(detectChromeExecutable({ platform: 'linux', env: {}, exists: () => false }), null);
});

test('Linux + Docker 环境生成 --no-sandbox 与 --disable-dev-shm-usage', () => {
  const opts = buildLaunchOptions(browserCfg(), {
    platform: 'linux',
    env: { VISA_NO_SANDBOX: '1', VISA_DISABLE_DEV_SHM: '1' },
    detect: () => '/usr/bin/chromium',
  });
  assert.ok(opts.args.includes('--no-sandbox'));
  assert.ok(opts.args.includes('--disable-setuid-sandbox'));
  assert.ok(opts.args.includes('--disable-dev-shm-usage'));
  assert.equal(opts.executablePath, '/usr/bin/chromium');
});

test('headless 模式使用固定 viewport，有头模式用 null viewport', () => {
  const cfg = browserCfg();
  const headless = buildLaunchOptions({ browser: { ...cfg.browser, headless: true } }, { platform: 'win32', detect: () => null });
  const headed = buildLaunchOptions(cfg, { platform: 'win32', detect: () => null });
  assert.deepEqual(headless.viewport, { width: 1440, height: 900 });
  assert.equal(headed.viewport, null);
});

test('显式 executablePath 优先于 channel', () => {
  const cfg = browserCfg();
  cfg.browser.executablePath = '/custom/chrome';
  cfg.browser.channel = 'chrome';
  const opts = buildLaunchOptions(cfg, { platform: 'linux', detect: () => null });
  assert.equal(opts.executablePath, '/custom/chrome');
  assert.equal(opts.channel, undefined);
});

test('browser.proxy 会传递给 Playwright', () => {
  const cfg = browserCfg();
  cfg.browser.proxy = 'http://127.0.0.1:7897';
  const opts = buildLaunchOptions(cfg, { platform: 'win32', detect: () => null });
  assert.deepEqual(opts.proxy, { server: 'http://127.0.0.1:7897' });
});

test('平台候选路径覆盖三大平台', () => {
  for (const platform of ['win32', 'darwin', 'linux']) {
    assert.ok(Array.isArray(PLATFORM_CHROME_CANDIDATES[platform]));
    assert.ok(PLATFORM_CHROME_CANDIDATES[platform].length > 0);
  }
});

test('expandEnv 递归替换 ${VAR}', () => {  process.env.__VISA_TEST_KEY = 'secret-value';
  const input = {
    a: '${__VISA_TEST_KEY}',
    b: ['x-${__VISA_TEST_KEY}', 42],
    c: { d: '${__VISA_TEST_KEY}/suffix' },
  };
  const out = expandEnv(input);
  assert.equal(out.a, 'secret-value');
  assert.deepEqual(out.b, ['x-secret-value', 42]);
  assert.equal(out.c.d, 'secret-value/suffix');
  delete process.env.__VISA_TEST_KEY;
});

test('配置校验：NIV 缺少护照号/姓氏时报错', () => {
  const base = structuredClone(DEFAULT_CONFIG);
  base.caseNumber = 'AA00ABCDEF';
  base.location = 'CHINA, BEIJING';
  base.passportNumber = 'E12345678';
  base.surname = 'ZHANG';
  assert.doesNotThrow(() => validateConfig(base));

  const noPassport = structuredClone(base);
  noPassport.passportNumber = '';
  assert.throws(() => validateConfig(noPassport), /passportNumber/);

  const noSurname = structuredClone(base);
  noSurname.surname = '';
  assert.throws(() => validateConfig(noSurname), /surname/);
});

test('配置校验：监控间隔不得低于下限', () => {
  const base = structuredClone(DEFAULT_CONFIG);
  base.caseNumber = 'AA00ABCDEF';
  base.location = 'CHINA, BEIJING';
  base.passportNumber = 'E12345678';
  base.surname = 'ZHANG';
  base.monitor.intervalMinutes = 10;
  assert.throws(() => validateConfig(base), /minIntervalMinutes/);
});

test('配置校验：启用通知渠道时必需字段缺失会报错', () => {
  const base = structuredClone(DEFAULT_CONFIG);
  base.caseNumber = 'AA00ABCDEF';
  base.location = 'CHINA, BEIJING';
  base.passportNumber = 'E12345678';
  base.surname = 'ZHANG';
  base.notify.channels = [{ type: 'telegram', enabled: true, token: '', chatId: '' }];
  assert.throws(() => validateConfig(base), /telegram/);
});

test('配置校验：lark-cli 渠道缺少接收方会报错', () => {
  const base = structuredClone(DEFAULT_CONFIG);
  base.caseNumber = 'AA00ABCDEF';
  base.location = 'CHINA, BEIJING';
  base.passportNumber = 'E12345678';
  base.surname = 'ZHANG';
  base.notify.channels = [{ type: 'lark-cli', enabled: true, executable: 'lark-cli', identity: 'bot', userId: '', chatId: '' }];
  assert.throws(() => validateConfig(base), /lark-cli/);
});

test('视觉模型协议推断：anthropic 关键词 / 其余按 openai', () => {
  assert.equal(inferApiType('https://api.anthropic.com/v1'), 'anthropic');
  assert.equal(inferApiType('https://api.openai.com/v1'), 'openai');
  assert.equal(inferApiType('http://127.0.0.1:11434/v1'), 'openai');
});
