import test from 'node:test';
import assert from 'node:assert/strict';
import { parseOutcome, extractFields, formatFields, normalizeText } from '../src/parse.js';
import { extractCodeCandidate } from '../src/captcha.js';

const RESULT_PAGE = `
Visa Status Check

Application ID: AA00ABCDEF
Passport Number: E12345678
Surname: ZHANG
Visa Type: B1/B2
Status: Issued
Status Details: Your visa has been issued. Please allow 10 working days for delivery.
Case Last Updated: 02-Jan-2025
`;

const RESULT_PAGE_NO_COLON = `
Visa Status Check
Application ID
AA00ABCDEF
Status
Administrative Processing
Status Details
Your case is undergoing administrative processing.
Case Last Updated
15-Dec-2024
`;

const CAPTCHA_ERROR_PAGE = `
Visa Status Check
Enter the code as shown
The code you entered did not match the code shown in the image. Please try again.
`;

const NOT_FOUND_PAGE = `
Visa Status Check
Please select a location and enter your Application ID or Case Number.
Enter the code as shown
Your search did not return any data.
`;

const VALIDATION_ERROR_PAGE = `
Visa Status Check
Passport Number is required.
Enter the code as shown
`;

const FORM_PAGE = `
Visa Status Check
Visa Application Type
Please select a location and enter your Application ID or Case Number.
Enter the code as shown
`;

test('normalizeText 折叠空白行', () => {
  assert.equal(normalizeText(' a \n\n  b\tc '), 'a\nb c');
});

test('解析成功结果页（冒号分隔）', () => {
  const out = parseOutcome(RESULT_PAGE);
  assert.equal(out.type, 'result');
  assert.equal(out.fields['Status'], 'Issued');
  assert.equal(out.fields['Application ID'], 'AA00ABCDEF');
  assert.equal(out.fields['Case Last Updated'], '02-Jan-2025');
});

test('解析成功结果页（标签与值分行）', () => {
  const out = parseOutcome(RESULT_PAGE_NO_COLON);
  assert.equal(out.type, 'result');
  assert.equal(out.fields['Status'], 'Administrative Processing');
  assert.equal(out.fields['Case Last Updated'], '15-Dec-2024');
  assert.match(out.fields['Status Details'], /administrative processing/i);
});

test('识别验证码错误页', () => {
  const out = parseOutcome(CAPTCHA_ERROR_PAGE);
  assert.equal(out.type, 'captcha-error');
});

test('识别查无记录页', () => {
  const out = parseOutcome(NOT_FOUND_PAGE);
  assert.equal(out.type, 'not-found');
  assert.match(out.message, /did not return any data/i);
});

test('识别表单校验错误页（必填项缺失）', () => {
  const out = parseOutcome(VALIDATION_ERROR_PAGE);
  assert.equal(out.type, 'validation-error');
  assert.match(out.message, /required/i);
});

test('停留在表单页 = pending', () => {
  const out = parseOutcome(FORM_PAGE);
  assert.equal(out.type, 'pending');
});

test('空内容或未知内容标记 error', () => {
  assert.equal(parseOutcome('').type, 'error');
  assert.equal(parseOutcome('Something completely unexpected happened').type, 'error');
});

test('extractFields 忽略重复与空值', () => {
  const fields = extractFields('Status: Issued\nStatus: Issued\nApplication ID:\n');
  assert.equal(fields['Status'], 'Issued');
  assert.equal(fields['Application ID'], undefined);
});

test('formatFields 按固定顺序输出', () => {
  const text = formatFields({ Status: 'Issued', 'Application ID': 'AA00ABCDEF', 'Case Last Updated': '02-Jan-2025' });
  assert.match(text, /^Application ID/m);
  assert.match(text, /Status: Issued/);
});

test('extractCodeCandidate 常见模型输出', () => {
  assert.equal(extractCodeCandidate('6PXV4V'), '6PXV4V');
  assert.equal(extractCodeCandidate('验证码是 6PXV4V'), '6PXV4V');
  assert.equal(extractCodeCandidate('The code is GKPXLW'), 'GKPXLW');
  assert.equal(extractCodeCandidate('code: 4B7Q'), '4B7Q');
  assert.equal(extractCodeCandidate('"Z9K2LM"'), 'Z9K2LM');
  assert.equal(extractCodeCandidate('无法识别'), null);
  assert.equal(extractCodeCandidate(''), null);
});

test('extractCodeCandidate 不把普通英文单词当验证码', () => {
  assert.equal(extractCodeCandidate('The code is CODE'), null);
  assert.equal(extractCodeCandidate('The code is AB'), null);
});

test('extractCodeCandidate 允许纯字母验证码', () => {
  assert.equal(extractCodeCandidate('The code is GKPXLW'), 'GKPXLW');
});

const REAL_RESULT_PAGE = `
Visa Status Check
NONIMMIGRANT VISA APPLICATION
Refused
Application ID or Case Number : AA00TEST01
Case Created: 25-Nov-2026
Case Last Updated: 30-Nov-2026
A U.S. consular officer has adjudicated and refused your visa application. Please follow any instructions provided by the consular officer.
For more information, please visit TRAVEL.STATE.GOV or the website for the Embassy or Consulate at which you made your visa application.
Close
Visa Status Check
Welcome! On this website, you can check your U.S. visa application status.
Enter the code as shown
`;

test('解析真实 CEAC 结果页（结果页底部带表单）', () => {
  const out = parseOutcome(REAL_RESULT_PAGE);
  assert.equal(out.type, 'result');
  assert.equal(out.fields.Status, 'Refused');
  assert.equal(out.fields['Application ID'], 'AA00TEST01');
  assert.equal(out.fields['Case Created'], '25-Nov-2026');
  assert.equal(out.fields['Case Last Updated'], '30-Nov-2026');
  assert.match(out.fields['Status Details'], /consular officer/i);
});

test('解析多词状态（Administrative Processing）', () => {
  const page = REAL_RESULT_PAGE.replace('Refused', 'Administrative Processing');
  const out = parseOutcome(page);
  assert.equal(out.type, 'result');
  assert.equal(out.fields.Status, 'Administrative Processing');
});
