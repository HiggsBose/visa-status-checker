#!/usr/bin/env node
// 命令行入口：一次性查询 / 定时监控 / 测试通知 / 生成配置。
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, ROOT } from './config.js';
import { Logger, ensureDir } from './util.js';
import { runQuery } from './query.js';
import { runMonitor, seedSummaryStats } from './monitor.js';
import { notifyTest, notifyAll, buildSummaryPayload } from './notify.js';
import { savePeriodStats, createPeriodStats, formatDateTimeInTz } from './state.js';
import { loadTracking, buildTimingReport } from './tracking.js';
import { formatFields } from './parse.js';
import { CEAC_URL } from './ceac.js';

const VERSION = '1.0.0';

const HELP = `
美签（CEAC）状态查询 / 监控工具 v${VERSION}

用法：
  node src/cli.js                     查询一次
  node src/cli.js --monitor           定时监控并通知
  node src/cli.js --notify-test       发送一条测试通知
  node src/cli.js --init              生成 config.json 模板

查询参数（也可直接写进 config.json）：
  --visa-type <IV|NIV>   签证类型，默认 NIV
  --location <地点>      NIV 必填，如 "CHINA, BEIJING"
  --case <号码>          NIV 填 Application ID；IV 填 Case Number
  --passport <号码>      护照号（NIV 必填）
  --surname <姓氏>       姓氏前 5 个字母（NIV 必填）

运行参数：
  --config <文件>        指定配置文件（默认 ./config.json）
  --solver <auto|dsh|api|manual>   验证码识别方式
  --headless             无头模式（Linux 服务器建议配合 xvfb）
  --manual               手动输入验证码（有头模式）
  --dry-run              只填表不提交
  --json                 以 JSON 输出结果
  --keep-open            结束后不关闭浏览器
  --out <目录>           输出目录
  --monitor              定时监控模式
  --once                 监控模式只跑一轮
  --max-runs <N>         监控模式最多跑 N 轮
  --interval <分钟>      监控基础间隔
  --jitter <分钟>        监控间隔随机抖动
  --notify-test          发送测试通知
  --summary-now          立即发送一次区间总结（并重置统计）
  --report               查看计时报告（距离 Issued 多少天）
  --init                 生成配置模板
  -h, --help             显示帮助
  -v, --version          显示版本

示例：
  node src/cli.js --init
  node src/cli.js --case AA00XXXXXX --passport E12345678 --surname ZHANG
  node src/cli.js --monitor --interval 240 --jitter 60
`;

function parseArgs(argv) {
  const out = { _: [] };
  const valueFlags = new Set([
    'config', 'visa-type', 'type', 'location', 'case', 'passport', 'surname',
    'solver', 'out', 'interval', 'jitter', 'max-runs',
  ]);
  const boolFlags = new Set([
    'headless', 'headed', 'manual', 'dry-run', 'keep-open', 'json',
    'init', 'help', 'version', 'monitor', 'once', 'notify-test', 'summary-now', 'daily-summary-now', 'report', 'verbose',
  ]);
  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i];
    if (!raw.startsWith('-')) { out._.push(raw); continue; }
    const [name, inline] = raw.replace(/^--?/, '').split('=');
    if (valueFlags.has(name)) {
      const v = inline !== undefined ? inline : argv[++i];
      if (v === undefined) throw new Error(`参数 --${name} 缺少值`);
      out[name] = v;
    } else if (boolFlags.has(name)) {
      out[name] = true;
    } else {
      throw new Error(`未知参数：${raw}（用 --help 查看用法）`);
    }
  }
  return out;
}

function buildOverrides(args) {
  const o = {};
  const visaType = String(args['visa-type'] || args.type || '').toUpperCase();
  if (visaType) o.visaType = visaType;
  if (args.location) o.location = args.location;
  if (args.case) o.caseNumber = args.case;
  if (args.passport) o.passportNumber = args.passport;
  if (args.surname) o.surname = args.surname;
  if (args.solver) o.captcha = { solver: args.solver };
  if (args.manual) o.captcha = { ...(o.captcha || {}), solver: 'manual' };
  if (args.headless) o.browser = { headless: true };
  if (args['keep-open']) o.browser = { ...(o.browser || {}), keepOpen: true };
  if (args.out) o.output = { dir: args.out };
  if (args.interval) o.monitor = { intervalMinutes: Number(args.interval) };
  if (args.jitter) o.monitor = { ...(o.monitor || {}), jitterMinutes: Number(args.jitter) };
  return o;
}

function initConfig() {
  const example = path.join(ROOT, 'config.example.json');
  const target = path.join(ROOT, 'config.json');
  if (fs.existsSync(target)) {
    console.log(`config.json 已存在，未覆盖。模板见：${example}`);
    return 0;
  }
  if (!fs.existsSync(example)) throw new Error(`找不到模板：${example}`);
  fs.copyFileSync(example, target);
  console.log(`已生成配置模板：${target}`);
  console.log('请填写：caseNumber（必填）、location / passportNumber / surname（NIV 必填）');
  console.log('然后运行：node src/cli.js');
  return 0;
}

function printOutcome(outcome, log) {
  switch (outcome.type) {
    case 'dry-run':
      log.info('dry-run 完成：页面已打开、表单已填写，未提交查询。');
      break;
    case 'result': {
      const body = formatFields(outcome.fields || {});
      log.info('查询成功，结果如下：');
      console.log('\n' + (body || outcome.text));
      break;
    }
    case 'not-found':
      log.warn('CEAC 未找到该案号对应的记录：');
      console.log('\n' + (outcome.message || '（无详细信息）'));
      console.log('请核对 Application ID / Case Number、面签地点、护照号与姓氏是否与 DS-160 一致。');
      break;
    case 'validation-error':
      log.error('表单校验未通过（信息不完整或格式不对）：');
      console.log('\n' + (outcome.message || '（无详细信息）'));
      console.log('请检查 config.json：NIV 需 passportNumber 与 surname；IV 按页面提示填写。');
      break;
    case 'captcha-error':
      log.error('验证码多次未被接受，已放弃本次查询。可稍后重试，或使用 --solver manual。');
      break;
    default:
      log.error(outcome.message || '查询失败');
  }
}

function exitCodeFor(type) {
  if (type === 'result' || type === 'dry-run') return 0;
  if (type === 'not-found') return 2;
  if (type === 'captcha-error') return 3;
  if (type === 'validation-error') return 4;
  return 1;
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    console.error('用 --help 查看用法');
    process.exitCode = 1;
    return;
  }

  if (args.help) { console.log(HELP); return; }
  if (args.version) { console.log(VERSION); return; }
  if (args.init) { process.exitCode = initConfig(); return; }
  if (args.json) process.env.VISA_JSON = '1';

  const log = new Logger();
  try {
    if (args['notify-test']) {
      // 测试通知不需要完整的查询信息
      const cfg = loadConfig({ configPath: args.config, overrides: buildOverrides(args), validate: false });
      const results = await notifyTest(cfg, log);
      const failed = results.filter((r) => !r.ok).length;
      if (!results.length) log.warn('没有启用任何通知渠道');
      process.exitCode = failed ? 1 : 0;
      return;
    }

    if (args['summary-now'] || args['daily-summary-now']) {
      const cfg = loadConfig({ configPath: args.config, overrides: buildOverrides(args) });
      const tz = cfg.monitor.timeZone || 'Asia/Shanghai';
      const label = `${cfg.location || String(cfg.visaType).toUpperCase()} / ${String(cfg.visaType).toUpperCase()}`;
      const stats = seedSummaryStats(cfg, tz, log);
      const periodText = `${formatDateTimeInTz(stats.periodStart, tz)} → ${formatDateTimeInTz(new Date(), tz)}`;
      log.info(`发送总结：${periodText}，共 ${stats.runs} 次查询`);
      const results = await notifyAll(cfg, buildSummaryPayload({ label, stats, periodText }), log);
      // 手动发送同样重置区间，保持"上次通知 → 本次通知"的语义
      savePeriodStats(cfg.monitor.summaryStatsFile, createPeriodStats(new Date().toISOString()));
      process.exitCode = results.some((r) => !r.ok) ? 1 : 0;
      return;
    }

    if (args.report) {
      const cfg = loadConfig({ configPath: args.config, overrides: buildOverrides(args) });
      const tz = cfg.monitor.timeZone || 'Asia/Shanghai';
      const label = `${cfg.location || String(cfg.visaType).toUpperCase()} / ${String(cfg.visaType).toUpperCase()}`;
      const tracking = loadTracking(cfg.tracking.file);
      if (!tracking) {
        log.warn('还没有计时数据：先运行一次监控（node src/cli.js --monitor）即可开始计时');
        process.exitCode = 1;
        return;
      }
      const report = buildTimingReport(tracking, { label, now: new Date(), tz });
      if (args.json) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        console.log(`\n${report.text}\n`);
        log.info(`计时数据：${cfg.tracking.file}；报告文件：${cfg.tracking.reportFile}`);
      }
      process.exitCode = 0;
      return;
    }

    const cfg = loadConfig({ configPath: args.config, overrides: buildOverrides(args) });

    if (args.monitor || args.once) {
      const monitorLog = new Logger(path.join(cfg.output.dir, 'monitor.log'));
      const result = await runMonitor(cfg, {
        log: monitorLog,
        runOnce: !!args.once,
        maxRuns: args['max-runs'] !== undefined ? Number(args['max-runs']) : undefined,
      });
      process.exitCode = result.failures > 0 && result.runs === 0 ? 1 : 0;
      return;
    }

    const result = await runQuery(cfg, { log, dryRun: !!args['dry-run'] });
    if (args.json) {
      const { text, ...rest } = result.outcome;
      console.log(JSON.stringify({ type: result.outcome.type, ...rest }, null, 2));
    } else {
      printOutcome(result.outcome, log);
    }
    process.exitCode = exitCodeFor(result.outcome.type);
  } catch (e) {
    console.error(`\n执行失败：${e.message}`);
    process.exitCode = 1;
  }
}

await main();
