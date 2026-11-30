// 视觉模型调用：支持 Anthropic Messages 与 OpenAI Chat Completions 两种协议。
//
// 用途：验证码识别（也用于可选的 DSH 点击坐标辅助）。
// 默认从 DSH 桌面端配置读取代理端点；也可在 config.json 中显式配置任意视觉模型。
import fs from 'node:fs';
import path from 'node:path';
import { dshHome, readCredentials } from './dsh.js';
import { readYamlScalar } from './util.js';

const MEDIA_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

/** 读取本机 DSH 桌面端使用的模型端点（未安装 DSH 时返回 null）。 */
export function readDshProvider() {
  const file = path.join(dshHome(), 'profiles', 'desktop', 'cordis.patch.yml');
  if (!fs.existsSync(file)) return null;
  const text = fs.readFileSync(file, 'utf8');
  const baseURL = readYamlScalar(text, 'baseURL');
  const apiKeyEnv = readYamlScalar(text, 'apiKeyEnv');
  if (!baseURL || !apiKeyEnv) return null;
  const m = text.match(/agent-default-model:[\s\S]{0,400}?model:\s*([A-Za-z0-9._-]+)/);
  return { type: 'anthropic', baseURL, apiKeyEnv, model: m ? m[1] : 'deepseek-flash-cyber' };
}

export function inferApiType(baseURL) {
  // 只有显式写了 anthropic 的端点才按 Anthropic Messages 协议处理，其余按 OpenAI 兼容处理
  return /anthropic/i.test(String(baseURL)) ? 'anthropic' : 'openai';
}

function resolveApiKey(apiKeyEnv) {
  if (!apiKeyEnv) return '';
  if (process.env[apiKeyEnv]) return process.env[apiKeyEnv];
  const creds = readCredentials();
  return creds[apiKeyEnv] || '';
}

/**
 * 解析当前应使用的视觉模型端点。
 * @returns {{type:'anthropic'|'openai', baseURL:string, model:string, apiKeyEnv:string}|null}
 */
export function resolveVisionProvider(cfg) {
  const api = cfg?.captcha?.api || {};
  if (api.baseURL) {
    const type = api.type && api.type !== 'auto' ? api.type : inferApiType(api.baseURL);
    return {
      type,
      baseURL: api.baseURL,
      model: api.model || (type === 'anthropic' ? 'claude-3-5-sonnet-latest' : 'gpt-4o-mini'),
      apiKeyEnv: api.apiKeyEnv || 'VISION_API_KEY',
    };
  }
  const dsh = readDshProvider();
  if (dsh && resolveApiKey(dsh.apiKeyEnv)) return dsh;
  return null;
}

function isLocalEndpoint(baseURL) {
  return /localhost|127\.0\.0\.1|0\.0\.0\.0/i.test(String(baseURL));
}

async function callAnthropic({ provider, apiKey, prompt, imageBase64, mediaType, maxTokens, timeoutMs }) {
  const body = {
    model: provider.model,
    max_tokens: maxTokens,
    // 关闭思考：验证码识别是纯感知任务，开启思考只会变慢
    thinking: { type: 'disabled' },
    messages: [{
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: mediaType, data: imageBase64 } },
        { type: 'text', text: prompt },
      ],
    }],
  };
  const res = await fetch(`${provider.baseURL.replace(/\/+$/, '')}/messages`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`模型端点返回 HTTP ${res.status}：${text.slice(0, 300)}`);
  const data = JSON.parse(text);
  return (data.content || []).map((c) => c.text || '').join('').trim();
}

async function callOpenAI({ provider, apiKey, prompt, imageBase64, mediaType, maxTokens, timeoutMs }) {
  const body = {
    model: provider.model,
    max_tokens: maxTokens,
    messages: [{
      role: 'user',
      content: [
        { type: 'image_url', image_url: { url: `data:${mediaType};base64,${imageBase64}` } },
        { type: 'text', text: prompt },
      ],
    }],
  };
  const headers = { 'content-type': 'application/json' };
  if (apiKey) headers.authorization = `Bearer ${apiKey}`;
  const res = await fetch(`${provider.baseURL.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`模型端点返回 HTTP ${res.status}：${text.slice(0, 300)}`);
  const data = JSON.parse(text);
  const msg = data.choices?.[0]?.message?.content;
  if (typeof msg === 'string') return msg.trim();
  if (Array.isArray(msg)) return msg.map((p) => p.text || '').join('').trim();
  return '';
}

/**
 * 让视觉模型读一张图并回答。
 * @returns {Promise<string>} 模型返回的文本
 */
export async function askModel({ prompt, imagePath, cfg, log }) {
  const provider = resolveVisionProvider(cfg);
  if (!provider) {
    throw new Error('未配置视觉模型：请在 config.json 的 captcha.api 填写 baseURL / model（或本机安装 DSH），也可用 --solver manual 手动输入验证码');
  }
  const apiCfg = cfg.captcha?.api || {};
  const apiKey = resolveApiKey(provider.apiKeyEnv);
  if (!apiKey && !isLocalEndpoint(provider.baseURL)) {
    throw new Error(`缺少视觉模型密钥：请设置环境变量 ${provider.apiKeyEnv}（可写在 .env 中）`);
  }

  const image = fs.readFileSync(imagePath);
  const mediaType = MEDIA_TYPES[path.extname(imagePath).toLowerCase()] || 'image/png';
  const started = Date.now();
  const common = {
    provider,
    apiKey,
    prompt,
    imageBase64: image.toString('base64'),
    mediaType,
    maxTokens: apiCfg.maxTokens || 128,
    timeoutMs: apiCfg.timeoutMs || 30000,
  };
  const out = provider.type === 'anthropic' ? await callAnthropic(common) : await callOpenAI(common);
  log?.debug?.(`视觉模型调用耗时 ${Date.now() - started}ms，返回 ${JSON.stringify(out)}`);
  return out;
}
