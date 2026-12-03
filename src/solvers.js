// 验证码识别器：dsh（默认，调用 DSH agent）→ api（直连 DSH 同款模型）→ manual（人工）。
import readline from 'node:readline/promises';
import { runDshHeadless } from './dsh.js';
import { askModel } from './model-api.js';
import { extractCodeCandidate } from './captcha.js';

const dshPrompt = (imgPath) => `这是一张美国签证状态查询页面（CEAC）的图形验证码图片：${imgPath}

请只读取一次该图片，直接输出图中的验证码字符（大写字母和数字）。
硬性要求：
1. 只输出字符本身，不要输出解释、标点、空格或引号；
2. 禁止调用 pwsh/bash 或任何其他工具放大、裁剪、重复读图；
3. 如果个别字符难以辨认，给出你最可能的判断，不要回答"无法识别"。`;

const apiPrompt = '这是一张人机验证码图片（深色背景、白色扭曲字符、可能带干扰线）。识别图中的字符，只输出字符本身（大写字母和数字），不要解释，不要标点或空格。';

async function askManual(imagePath, log) {
  log.info(`请查看验证码图片：${imagePath}`);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const ans = await rl.question('输入验证码后回车：');
    return ans.trim();
  } finally {
    rl.close();
  }
}

/**
 * 创建验证码识别器。
 * solver 取值：auto（dsh→api→manual）| dsh | api | manual
 */
/** 根据配置决定验证码识别顺序（纯函数，便于测试）。 */
export function buildSolverOrder(cfg, { isTTY = process.stdin.isTTY } = {}) {
  const configured = cfg?.captcha?.solver || 'auto';
  if (configured === 'auto') return isTTY ? ['dsh', 'api', 'manual'] : ['dsh', 'api'];
  return [configured];
}

export function createCaptchaSolver(cfg, log) {
  const configured = cfg.captcha.solver || 'auto';
  const order = buildSolverOrder(cfg);
  const finite = order.filter((s) => ['dsh', 'api', 'manual'].includes(s));

  async function solveWith(name, imagePath) {
    if (name === 'dsh') {
      log.info('调用 DSH agent 识别验证码…');
      const r = await runDshHeadless(dshPrompt(imagePath), { cfg, log });
      if (!r.ok) {
        throw new Error(r.timedOut ? `DSH 调用超时（${r.timedOut && r.elapsedMs}ms）` : `DSH 调用失败：${r.stderr.slice(-300) || `exit=${r.code}`}`);
      }
      return r.answer;
    }
    if (name === 'api') {
      log.info('直接调用 DSH 同款模型端点识别验证码（快速通道）…');
      return askModel({ prompt: apiPrompt, imagePath, cfg, log });
    }
    if (!process.stdin.isTTY) {
      throw new Error('manual 验证码需要交互终端；后台/服务运行时请使用 --solver api 或 dsh');
    }
    return askManual(imagePath, log);
  }

  return {
    /** @returns {Promise<{code:string, solver:string, raw:string}>} */
    async solve(imagePath, { attempt } = {}) {
      const errors = [];
      for (const name of finite) {
        try {
          const raw = await solveWith(name, imagePath);
          const code = extractCodeCandidate(raw, cfg.captcha);
          if (!code) throw new Error(`未能从回答中提取验证码：${JSON.stringify(String(raw).slice(0, 100))}`);
          return { code: code.toUpperCase(), solver: name, raw };
        } catch (e) {
          errors.push(`${name}: ${e.message}`);
          log.warn(`验证码识别方式「${name}」失败：${e.message}`);
        }
      }
      if (configured === 'auto' && process.stdin.isTTY) {
        // 所有自动方式失败时，最后一次机会交给人工
        try {
          const raw = await askManual(imagePath, log);
          const code = extractCodeCandidate(raw, cfg.captcha);
          if (code) return { code: code.toUpperCase(), solver: 'manual', raw };
          errors.push('manual: 输入无法解析为验证码');
        } catch (e) {
          errors.push(`manual: ${e.message}`);
        }
      }
      throw new Error(`所有验证码识别方式均失败：\n  - ${errors.join('\n  - ')}`);
    },
  };
}
