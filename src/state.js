// 监控状态：持久化上次查询结果，并计算与本次结果的差异。
//
// 隐私设计：状态文件只存案号的 SHA-256 前缀（caseKey）与脱敏案号，
// 不落盘完整案号 / 护照号 / 姓氏。
import fs from 'node:fs';
import path from 'node:path';
import { ensureDir, sha256Hex } from './util.js';

export const STATUS_FIELDS = ['Status', 'StatusDetails', 'Case Last Updated'];

export function caseKey(visaType, caseNumber) {
  return sha256Hex(`${String(visaType).toUpperCase()}:${String(caseNumber).trim().toUpperCase()}`).slice(0, 16);
}

export function normalizeFieldValue(v) {
  return String(v ?? '').replace(/\s+/g, ' ').trim();
}

/** 挑出需要比对的字段（只保留有值的，且按固定顺序）。 */
export function pickStatusFields(fields = {}, keys = STATUS_FIELDS) {
  const out = {};
  for (const key of keys) {
    const v = normalizeFieldValue(fields[key]);
    if (v) out[key] = v;
  }
  return out;
}

/**
 * 计算状态差异。
 * @returns {{kind:'baseline'|'changed'|'unchanged', changes:Array<{key:string,from:string,to:string}>}}
 */
export function computeStatusChange({ previous, fields, statusFields = STATUS_FIELDS }) {
  const next = pickStatusFields(fields, statusFields);
  if (!previous || !previous.fields) return { kind: 'baseline', changes: [], next };
  const prev = previous.fields || {};
  const changes = [];
  for (const key of statusFields) {
    const from = normalizeFieldValue(prev[key]);
    const to = normalizeFieldValue(next[key]);
    if (from !== to) changes.push({ key, from: from || '(空)', to: to || '(空)' });
  }
  return { kind: changes.length ? 'changed' : 'unchanged', changes, next };
}

export function loadState(file) {
  try {
    if (!fs.existsSync(file)) return null;
    const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function saveState(file, state) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

/** 构造本轮结束后的新状态。 */
export function nextState({ previous, caseKey: key, caseMasked, visaType, location, fields, runCount, failures, now }) {
  return {
    version: 1,
    caseKey: key,
    caseMasked,
    visaType,
    location,
    fields: pickStatusFields(fields || {}, STATUS_FIELDS),
    updatedAt: now || new Date().toISOString(),
    runCount: (previous?.runCount || 0) + (runCount ?? 1),
    consecutiveFailures: failures ?? 0,
    lastNotifiedAt: previous?.lastNotifiedAt || null,
  };
}
