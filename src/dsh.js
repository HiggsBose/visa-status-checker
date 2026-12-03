// 涓?DeepSeek Harness锛圖SH锛塁LI 浜や簰锛?//  - 瀹氫綅鏈満 dsh 鍚姩鍣?//  - 璇诲彇 DSH 鍑嵁锛垀/.dsh/.credentials.yaml锛?//  - 浠?headless 鏂瑰紡璋冪敤 DSH agent 瀹屾垚涓€娆?璇诲浘"浠诲姟
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { stripAnsi } from './util.js';

export const DSH_APP_DIR_HINTS = [
  'D:\\deepseek-harness',
  path.join(process.env.LOCALAPPDATA || '', 'Programs', 'DeepSeek Harness'),
  path.join(process.env.ProgramFiles || 'C:\\Program Files', 'DeepSeek Harness'),
];

export function dshHome() {
  return process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
}

/** 璇诲彇 ~/.dsh/.credentials.yaml 涓?refs 娈电殑閿€硷紙妯″瀷 API key 绛夛級銆?*/
export function readCredentials() {
  const file = path.join(dshHome(), '.credentials.yaml');
  const out = {};
  if (!fs.existsSync(file)) return out;
  const text = fs.readFileSync(file, 'utf8');
  let inRefs = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^refs:\s*$/.test(line)) { inRefs = true; continue; }
    if (/^\S/.test(line)) { inRefs = false; continue; }
    if (!inRefs) continue;
    const m = line.match(/^\s+([A-Za-z0-9_]+)\s*:\s*"?([^"\r\n]*)"?\s*$/);
    if (m) out[m[1]] = m[2].trim();
  }
  return out;
}

/** 鍦ㄦ湰鏈哄鎵?dsh 鍚姩鍣紙dsh.cmd锛夈€?*/
export function findDshCommand(explicit) {
  const candidates = [];
  if (explicit) candidates.push(explicit);
  if (process.env.DSH_CLI) candidates.push(process.env.DSH_CLI);
  if (process.env.DSH_APP_DIR) {
    candidates.push(path.join(process.env.DSH_APP_DIR, 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd'));
  }
  for (const dir of DSH_APP_DIR_HINTS) {
    if (!dir) continue;
    candidates.push(path.join(dir, 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd'));
  }
  for (const c of candidates) {
    if (c && fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }
  // 鍏滃簳锛歅ATH 涓殑 dsh
  const exts = ['.cmd', '.bat', '.exe', ''];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    for (const ext of exts) {
      const p = path.join(dir, `dsh${ext}`);
      try { if (fs.existsSync(p) && fs.statSync(p).isFile()) return p; } catch { /* 蹇界暐鏃犳晥 PATH 椤?*/ }
    }
  }
  return null;
}

/**
 * 鎶?dsh.cmd 杞崲鎴愬彲鐩存帴 spawn 鐨勫惎鍔ㄦ柟寮忥紝閬垮厤 cmd.exe 鐨勫紩鍙峰湴鐙便€? * dsh.cmd 鐨勫唴瀹规槸锛欵LECTRON_RUN_AS_NODE=1 "<app>\DeepSeek Harness.exe" --expose-internals
 *   "<app>\resources\app.asar\dsh\node_modules\@deepseek-ai\dsh-desktop-host\lib\cli.js" %*
 */
function buildLaunchSpec(command) {
  const resolved = path.resolve(command);
  if (/dsh\.(cmd|bat)$/i.test(resolved)) {
    const appDir = path.resolve(path.dirname(resolved), '..', '..', '..', '..');
    const exe = path.join(appDir, 'DeepSeek Harness.exe');
    const cli = path.join(
      appDir, 'resources', 'app.asar', 'dsh', 'node_modules',
      '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js',
    );
    if (fs.existsSync(exe)) {
      return {
        file: exe,
        prefix: ['--expose-internals', cli],
        env: { ELECTRON_RUN_AS_NODE: '1' },
        shell: false,
      };
    }
    return { file: process.env.ComSpec || 'cmd.exe', prefix: ['/d', '/s', '/c', `"${resolved}"`], env: {}, shell: false, cmdWrapper: true };
  }
  return { file: resolved, prefix: [], env: {}, shell: false };
}

const quoteWin = (s) => `"${String(s).replace(/"/g, '""')}"`;

/**
 * 璋冪敤 `dsh --profile headless --patch <patchFile> <task>`锛岃繑鍥炴渶缁堝洖绛斻€? * @returns {Promise<{ok:boolean, answer:string, stdout:string, stderr:string, code:number|null, timedOut:boolean, elapsedMs:number}>}
 */
export function runDshHeadless(task, { cfg, log } = {}) {
  const dshCfg = cfg?.captcha?.dsh || {};
  const command = findDshCommand(dshCfg.command);
  if (!command) throw new Error('鏈壘鍒?dsh 鍚姩鍣紝璇烽厤缃?captcha.dsh.command');
  const patchFile = dshCfg.patchFile;
  if (patchFile && !fs.existsSync(patchFile)) {
    throw new Error(`dsh patch 鏂囦欢涓嶅瓨鍦細${patchFile}锛堢敤浜庤 headless profile 浣跨敤涓庢闈㈢鐩稿悓鐨勬ā鍨嬬鐐癸級`);
  }

  const spec = buildLaunchSpec(command);
  const profile = dshCfg.profile || 'headless';
  const args = [...spec.prefix, '--profile', profile];
  if (patchFile) args.push('--patch', patchFile);
  args.push(task);

  const creds = readCredentials();
  const env = {
    ...process.env,
    ...spec.env,
    ...(creds.DEEPSEEK_PROXY_API_KEY ? { DEEPSEEK_PROXY_API_KEY: creds.DEEPSEEK_PROXY_API_KEY } : {}),
    ...(creds.DEEPSEEK_API_KEY ? { DEEPSEEK_API_KEY: creds.DEEPSEEK_API_KEY } : {}),
  };

  const timeoutMs = dshCfg.timeoutMs || 120000;
  const started = Date.now();

  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;

    let child;
    try {
      child = spawn(spec.file, args, {
        cwd: process.cwd(),
        env,
        windowsHide: true,
        shell: spec.shell,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (e) {
      return resolve({ ok: false, answer: '', stdout: '', stderr: String(e), code: null, timedOut: false, elapsedMs: 0 });
    }

    const killTree = () => {
      try {
        if (process.platform === 'win32') {
          spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        } else {
          child.kill('SIGKILL');
        }
      } catch { /* 杩涚▼鍙兘宸查€€鍑?*/ }
    };

    const timer = setTimeout(() => {
      if (settled) return;
      timedOut = true;
      killTree();
      // 兜底：即使子进程没有触发 close，也不能让调用方永久挂起
      setTimeout(() => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ ok: false, answer: '', stdout, stderr, code: null, timedOut: true, elapsedMs: Date.now() - started });
      }, 5000);
    }, timeoutMs);

    child.stdout.on('data', (d) => { stdout += d.toString('utf8'); });
    child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });

    child.on('error', (e) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, answer: '', stdout, stderr: stderr + '\n' + e.message, code: null, timedOut, elapsedMs: Date.now() - started });
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const answer = stripAnsi(stdout).trim();
      const ok = !timedOut && code === 0 && answer.length > 0;
      log?.debug?.(`dsh headless 閫€鍑虹爜=${code} 瓒呮椂=${timedOut} 鐢ㄦ椂=${Date.now() - started}ms`);
      resolve({ ok, answer, stdout, stderr, code, timedOut, elapsedMs: Date.now() - started });
    });
  });
}
