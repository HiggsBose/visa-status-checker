// 解析 CEAC 查询结果页 / 错误提示。
// 纯函数，便于用固定文本做单元测试。

const CAPTCHA_ERROR_RE = [
  /code you entered (?:did not|doesn'?t) match/i,
  /invalid (?:verification )?code/i,
  /the code (?:is|you entered is) (?:invalid|incorrect)/i,
  /does not match the (?:code|image)/i,
];

const NOT_FOUND_RE = [
  /your search did not return any data/i,
  /did not return any (?:data|results)/i,
  /case number you entered is invalid/i,
  /case number you have entered (?:is invalid|does not exist)/i,
  /we cannot find (?:a |your )?case/i,
  /no records? (?:found|match)/i,
  /your case (?:number )?(?:was )?not found/i,
  /invalid application id/i,
];

// 表单校验错误（例如 NIV 必填 Passport Number）
const VALIDATION_ERROR_RE = [
  /\b(?:passport number|surname|application id|case number|captcha|location) is required\b/i,
  /\bis required\b/i,
  /please correct the following/i,
];

export const RESULT_LABELS = [
  'Application ID',
  'Immigrant Visa Case Number',
  'Case Number',
  'Passport Number',
  'Surname',
  'Visa Type',
  'Status Details',
  'Case Last Updated',
  'Case Creation Date',
  'Status',
];

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function normalizeText(raw) {
  return String(raw ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

/** 从结果文本中提取 "字段: 值" 形式的信息。 */
export function extractFields(text) {
  const lines = normalizeText(text).split('\n');
  const fields = {};
  const isLabelLine = (line) => RESULT_LABELS.some((l) => line.toLowerCase() === l.toLowerCase());

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const label of RESULT_LABELS) {
      const inline = line.match(new RegExp(`^${escapeRe(label)}\\s*[:：]\\s*(.+)$`, 'i'));
      if (inline) {
        if (!(label in fields)) fields[label] = inline[1].trim();
        continue;
      }
      if (line.toLowerCase() === label.toLowerCase() && lines[i + 1] && !isLabelLine(lines[i + 1])) {
        const next = lines[i + 1];
        // 下一行若是另一个字段的 "标签: 值"，则它不是值
        if (!RESULT_LABELS.some((l) => new RegExp(`^${escapeRe(l)}\\s*[:：]`, 'i').test(next))) {
          if (!(label in fields)) fields[label] = next.trim();
          i += 1;
        }
      }
    }
  }
  return fields;
}

/**
 * 判定当前页面处于什么状态。
 * @returns {{type:'pending'|'captcha-error'|'not-found'|'result'|'error', fields?:object, message?:string, text:string}}
 */
export function parseOutcome(rawText) {
  const text = normalizeText(rawText);
  const onForm = /Enter the code as shown/i.test(text);
  const fields = extractFields(text);
  const fieldKeys = Object.keys(fields);
  // 结果页：能稳定解析出多个字段，或至少解析出 Status 与另一个字段
  const hasResultLabels = fieldKeys.length >= 2
    || (Boolean(fields['Status']) && fieldKeys.length >= 1);

  if (CAPTCHA_ERROR_RE.some((re) => re.test(text))) {
    return { type: 'captcha-error', text };
  }
  if (NOT_FOUND_RE.some((re) => re.test(text))) {
    return { type: 'not-found', message: firstMatchLine(text, NOT_FOUND_RE), text };
  }
  if (VALIDATION_ERROR_RE.some((re) => re.test(text))) {
    return { type: 'validation-error', message: firstMatchLine(text, VALIDATION_ERROR_RE), text };
  }
  if (hasResultLabels && !onForm) {
    return { type: 'result', fields, text };
  }
  if (onForm) {
    return { type: 'pending', text };
  }
  return { type: 'error', message: '无法识别的页面内容（可能是站点改版或网络错误）', text };
}

function firstMatchLine(text, patterns) {
  for (const line of text.split('\n')) {
    if (patterns.some((re) => re.test(line))) return line;
  }
  return '';
}

/** 把字段对象格式化成便于阅读的多行文本。 */
export function formatFields(fields) {
  const order = RESULT_LABELS.filter((l) => l in fields);
  const seen = new Set();
  const lines = [];
  for (const key of order) {
    const v = fields[key];
    if (v && !seen.has(v)) {
      seen.add(v);
      lines.push(`${key}: ${v}`);
    }
  }
  return lines.join('\n');
}
