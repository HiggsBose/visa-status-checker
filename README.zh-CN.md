# visa-status-checker

**像普通人一样查询美国签证（CEAC）状态** —— 真实浏览器、拟人鼠标轨迹、视觉模型识别图形验证码、定时监控 + 推送通知。

[![test](https://github.com/HiggsBose/visa-status-checker/actions/workflows/test.yml/badge.svg)](https://github.com/HiggsBose/visa-status-checker/actions/workflows/test.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

> English: [README.md](README.md)

---

## ⚠️ 合规声明

- 本项目仅供**查询本人（或经本人明确授权的申请人）的签证状态**，属于个人自查的小工具。
- 它**不绕过任何安全机制**、不购买打码平台、不做批量采集：只是把"一个人打开网页、填表、看验证码、点提交"自动化。
- 请遵守 [CEAC 使用条款](https://ceac.state.gov/) 与当地法律法规。**不要**查询他人信息、不要高频请求。
- 与美国国务院无任何关联。因滥用产生的后果由使用者自行承担。

---

## 特性

- **真实浏览器**：有头 Chrome（Linux/Docker 用 Chromium + Xvfb），持久化 profile，随机节奏，拟人鼠标轨迹（贝塞尔曲线 + minimum-jerk 速度曲线 + 抖动 + 过冲回正）。
- **Cloudflare 人机验证**：先等真实浏览器自动通过；出现复选框时用拟人轨迹点击；仍不通过则转人工（有头窗口里手动点一下）。
- **验证码识别**：支持任意视觉模型（OpenAI 兼容 / Anthropic Messages），或本机 DeepSeek Harness（可选）。识别错误会被检测出来并自动换一张重试；没有视觉模型时退回手动输入。
- **定时监控**：带随机抖动的间隔（默认 4 小时 ± 1 小时，下限 1 小时），状态比对，只在**真的变化**时才通知。
- **通知渠道**：飞书 / Telegram / ntfy / 邮件 SMTP / 通用 webhook / Bark / 控制台。
- **跨平台**：Windows、macOS、Linux、Docker，每种都有一键启动脚本。
- **隐私优先**：仓库不含任何个人信息，日志脱敏，状态文件只存哈希。

---

## 工作原理

1. 启动**真实 Chrome** + 持久化 profile（Cookie 留存，二次运行通常直接通过 Cloudflare）。
2. 打开 `Status.aspx`，处理人机验证。
3. 选择签证类型 / 面签地点，填写案号、护照号、姓氏。
4. 抓取验证码图片 → 交给视觉模型识别 → 拟人输入 → 点击 Submit。
5. 解析结果页，拿到 `Status` / `StatusDetails` / `Case Last Updated`。
6. 监控模式下与上次状态比对，有变化时发送通知。

验证码被服务端拒绝时，自动刷新验证码并重试（默认最多 8 次），和真人操作一致。

---

## 环境要求

| 依赖 | 说明 |
| --- | --- |
| Node.js ≥ 20 | 无需构建 |
| Chrome / Chromium | Windows/macOS 装 Chrome；Linux `apt install chromium`；Docker 镜像已内置 |
| 视觉模型（**可选**） | 只有想全自动识别验证码才需要。任意支持图片输入的 OpenAI 兼容 / Anthropic 端点均可；不配则手动输入验证码 |

---

## 快速开始

### Windows

```powershell
git clone https://github.com/HiggsBose/visa-status-checker.git
cd visa-status-checker
.\start.cmd          # 首次运行会生成 config.json / .env
```

填写 `config.json` 后再运行：

```powershell
.\start.cmd
.\start.cmd --monitor      # 一直运行，有变化时通知
```

> 想让它开机/登录后自动常驻，用计划任务（日志在 `out\console.log`）：
>
> ```powershell
> powershell -ExecutionPolicy Bypass -File scripts\windows-task.ps1
> ```
>
> 取消：`Unregister-ScheduledTask -TaskName VisaStatusChecker -Confirm:$false`

### Linux / macOS

```bash
git clone https://github.com/HiggsBose/visa-status-checker.git
cd visa-status-checker
cp config.example.json config.json   # 填写案号等信息
cp .env.example .env                 # 可选：通知密钥
npm ci
npm start                            # 查询一次
npm run monitor                      # 定时监控
```

无显示器的服务器上，用 Xvfb 让 Chrome 以"有头"模式运行（Cloudflare 通过率更高）：

```bash
sudo apt install -y chromium xvfb
xvfb-run -a --server-args="-screen 0 1440x900x24" node src/cli.js --monitor
```

### Docker（服务器推荐）

```bash
git clone https://github.com/HiggsBose/visa-status-checker.git
cd visa-status-checker
cp config.example.json config.json   # 填写案号等信息
cp .env.example .env                 # 填写通知密钥
docker compose up -d --build
docker compose logs -f
```

镜像内置 Chromium + Xvfb，在容器内以有头模式运行。**容器里无法转人工输入验证码**，所以想全自动请配置 `captcha.api` 视觉模型。

容器内查询一次：

```bash
docker compose run --rm visa-status-checker node src/cli.js
```

---

## 配置说明（config.json）

### 查询对象

| 字段 | 说明 |
| --- | --- |
| `visaType` | `NIV`（非移民，默认）或 `IV`（移民） |
| `location` | **NIV 必填**，必须与下拉框文本一致，如 `"CHINA, BEIJING"` |
| `caseNumber` | NIV 填 Application ID（`AA` 开头 10 位）；IV 填 Case Number（如 `MTL1999626025`） |
| `passportNumber` | **NIV 必填**（CEAC 会提示 *Passport Number is required.*） |
| `surname` | **NIV 必填**，姓氏前 5 个字母（CEAC 会提示 *First 5 Letters of Surname is required.*） |

IV 若在 2022-01-01 前完成 DS-160，按页面提示护照号与姓氏填 `NA`。

### 浏览器

| 字段 | 说明 |
| --- | --- |
| `headless` | 保持 `false`。有头模式 Cloudflare 通过率高，且能转人工 |
| `channel` / `executablePath` | 留空自动探测；也可显式指定 |
| `userDataDir` | 持久化 profile 目录（默认 `.chrome-profile`） |
| `noSandbox` | Docker/root 环境设 `true`（或 `VISA_NO_SANDBOX=1`） |
| `disableDevShm` | Docker 内设 `true`（或 `VISA_DISABLE_DEV_SHM=1`） |
| `hiddenDesktop` | **仅 Windows**：在隐藏桌面上运行有头 Chrome——窗口不显示，但仍是真实有头浏览器（不需要虚拟显示器驱动） |
| `hiddenDesktopPort` | 隐藏桌面模式的 CDP 调试端口（默认 19222） |
| proxy | 可选 HTTP 代理，如 http://127.0.0.1:7897。Playwright 启动的 Chrome 可能不走系统代理，填上可让程序与你日常 Chrome 使用同一出口 IP |

### 验证码

| 字段 | 说明 |
| --- | --- |
| `solver` | `auto`（dsh → api → manual）· `dsh` · `api` · `manual` |
| `maxAttempts` | 被拒后最多重试次数（默认 8） |
| `minLength` / `maxLength` | 合法字符长度（默认 4–6，对应 CEAC 的 BotDetect） |
| `api.type` | `auto` · `openai` · `anthropic` |
| `api.baseURL` / `api.model` | 视觉模型地址与模型名 |
| `api.apiKeyEnv` | 保存密钥的环境变量名（默认 `VISION_API_KEY`） |

### 监控

| 字段 | 说明 |
| --- | --- |
| `intervalMinutes` / `jitterMinutes` | 基础间隔 ± 随机抖动（默认 60 ± 5） |
| `minIntervalMinutes` | 硬下限（默认 30），**不建议调更低** |
| `maxRuns` | `0` = 永久运行 |
| `notifyOnFirstRun` | 第一次查询是否发送完整状态（默认 true） |
| `notifyOnFailure` / `failureNotifyEvery` | 连续失败 N 次后通知（默认关闭） |
| `changeReminderMinutes` | 状态变更后多少分钟再提醒一次（默认 5，0 = 关闭） |
| `summaryTimes` / `timeZone` | 每天发送总结的时间点（默认 `["10:30","22:00"]`）与时区 |
| `startupDelayMinutes` | 启动冷却：启动后先等 N 分钟再查询（默认 0；被封禁时可设 120） |
| `blockBackoffMaxMinutes` | 检测到 Cloudflare 封禁时的最大退避（默认 360 分钟，按 2ⁿ 递增） |
| `statusFields` | 参与比对的字段 |
| `stateFile` / `summaryStatsFile` | 状态文件与区间统计文件位置 |

### 通知渠道

`notify.channels` 是数组，只有 `enabled: true` 的渠道会生效：

```json
"notify": {
  "channels": [
    { "type": "feishu",   "enabled": true, "webhook": "${FEISHU_WEBHOOK}" },
    { "type": "lark-cli", "enabled": false, "executable": "lark-cli", "identity": "bot", "userId": "ou_xxx" },
    { "type": "telegram", "enabled": false, "token": "${TELEGRAM_BOT_TOKEN}", "chatId": "" },
    { "type": "ntfy",     "enabled": false, "url": "https://ntfy.sh", "topic": "my-visa" },
    { "type": "email",    "enabled": false, "to": "me@example.com",
      "smtp": { "host": "smtp.qq.com", "port": 465, "secure": true, "user": "me@qq.com", "pass": "${SMTP_PASS}" } },
    { "type": "webhook",  "enabled": false, "url": "https://example.com/hook" }
  ]
}
```

**用哪种通知比较好？**

| 渠道 | 适合谁 | 怎么配 |
| --- | --- | --- |
| **飞书 / Lark 自定义机器人** | 日常用飞书的人（手机直接收推送，国内直连） | 群设置 → 机器人 → 自定义机器人 → 复制 webhook，填到 `.env` 的 `FEISHU_WEBHOOK` |
| **飞书 CLI（`lark-cli`）** | 已经装了官方飞书 CLI 的人（免建群/免 webhook，直接私聊自己） | `npm i -g @larksuite/cli && lark-cli auth login`，渠道填 `"type": "lark-cli"` + 你的 `userId`（open_id）。默认用 bot 身份即可 |
| **Telegram Bot** | 开源项目用户、境外网络 | @BotFather 拿 token，向 @userinfobot 要 chat_id |
| **ntfy** | 零账号、开源友好 | 在 `ntfy.sh` 选个 topic，装 App 订阅 |
| **邮件 SMTP** | 通用兜底 | 填 SMTP 账号（QQ/163 用授权码） |
| **通用 webhook** | 接自己的自动化 / n8n / Slack 中转 | 任意接收 JSON 的 URL |

启用多个渠道会同时推送，单个渠道失败不影响其他渠道。

测试配置：

```bash
node src/cli.js --notify-test
```

---

## 验证码识别

`solver: "auto"` 的顺序：

1. **`dsh`**：本机装有 DeepSeek Harness CLI 时，调用一次 headless agent，用 `read_image` 读图后只回答字符。需要 `dsh-headless.yml` 指向一个 Anthropic Messages 兼容端点（参考 `dsh-headless.example.yml`）。
2. **`api`**：把验证码图片发给任意视觉模型，支持两种协议：
   - **OpenAI 兼容**（`POST /chat/completions` + `image_url` data URL）：OpenAI、Azure、Ollama、vLLM 等
   - **Anthropic Messages**（`POST /messages` + base64 图片）：Anthropic、以及 DeepSeek 内网代理
3. **`manual`**：打印验证码图片路径，由你在终端输入（仅限有头模式）。

示例：OpenAI 兼容

```json
"captcha": {
  "solver": "api",
  "api": { "type": "openai", "baseURL": "https://api.openai.com/v1", "model": "gpt-4o-mini", "apiKeyEnv": "VISION_API_KEY" }
}
```

示例：本地 Ollama（无需密钥）

```json
"captcha": {
  "solver": "api",
  "api": { "type": "openai", "baseURL": "http://127.0.0.1:11434/v1", "model": "qwen2.5vl:7b", "apiKeyEnv": "VISION_API_KEY" }
}
```

> 验证码识别不可能 100% 准确。工具会校验字符长度、提交后检测是否被拒、自动换图重试——和真人一样。

---

## 定时监控

```bash
node src/cli.js --monitor                 # 一直跑
node src/cli.js --monitor --once          # 只跑一轮（适合 cron / systemd timer）
node src/cli.js --monitor --interval 240 --jitter 60 --max-runs 12
node src/cli.js --report                  # 查看计时报告（距离 Issued 多少天）
node src/cli.js --summary-now             # 立即发一次区间总结（并重置统计）
```

每轮流程：

1. 执行一次完整查询（每次都是新验证码）。
2. 解析 `Status`、`StatusDetails`、`Case Last Updated`。
3. 与 `data/state.json` 比对。
4. 通知规则：
   - **第一次查询**：发送完整状态（`[美签初始状态]`）；
   - **状态无变化**：不发送；
   - **状态有变化**：立即发送最新状态（`[美签状态变更]`），并在 `changeReminderMinutes`（默认 5）分钟后再发一次提醒（`[美签状态提醒]`），避免漏看；
   - **每天 `summaryTimes`（默认 10:30 和 22:00）**：发送区间总结，统计"上次总结 → 本次总结"之间的查询次数、状态分布、失败次数；发送后统计区间自动重置。
5. 休眠 `intervalMinutes ± jitterMinutes`。

区间统计保存在 `data/summary-stats.json`，每次总结后重置；只含次数与状态分布，不含个人信息。

### 计时与报告

程序会自动记录"从开始计时到 Issued"的天数：

- **默认以程序第一次运行那天为第 1 天**；
- 也可以在 `config.json` 的 `tracking.interviewDate` 填写面签日期（`YYYY-MM-DD`），则以面签日期为第 1 天（之后再补填也会自动按面签日期重新计时）；
- 每次查询记录当天状态；**首次观察到 `Issued`** 时：
  - 自动生成 Markdown 报告 `data/tracking-report.md`；
  - 发送 `[美签计时]` 通知，包含 **Refused → Issued 天数** 和"从开始计时到 Issued"的天数；
- 随时查看：`node src/cli.js --report`（加 `--json` 输出机器可读）；
- 每日总结里会附带一行"计时：第 N 天（自 YYYY-MM-DD）"。

| 字段 | 说明 |
| --- | --- |
| `tracking.enabled` | 是否启用计时（默认 true） |
| `tracking.interviewDate` | 手动配置面签日期 `YYYY-MM-DD`；留空 = 以程序首次运行当天为第 1 天 |
| `tracking.refusedStatuses` / `issuedStatuses` | 触发计时的状态文本（默认 `Refused` / `Issued`） |
| `tracking.file` / `reportFile` | 计时数据与 Issued 报告的保存位置 |

状态文件示例：

```json
{
  "version": 1,
  "caseKey": "3f9c2e...",
  "caseMasked": "AA******01",
  "visaType": "NIV",
  "location": "CHINA, BEIJING",
  "fields": { "Status": "Issued", "Case Last Updated": "02-Jan-2025" },
  "runCount": 12,
  "consecutiveFailures": 0
}
```

**不会**写入完整案号、护照号或姓氏。

---

## 作为服务运行

### systemd（Linux）

```bash
sudo useradd -r -m -s /usr/sbin/nologin visa
sudo mkdir -p /opt/visa-status-checker
sudo cp -r ./* /opt/visa-status-checker/
sudo chown -R visa:visa /opt/visa-status-checker
sudo -u visa bash -c 'cd /opt/visa-status-checker && npm ci'
sudo cp deploy/visa-status-checker.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now visa-status-checker
journalctl -u visa-status-checker -f
```

unit 里用 `xvfb-run … node src/cli.js --monitor` 以非 root 用户运行。

### Docker

`docker-compose.yml` 已设置 `restart: unless-stopped`，`docker compose up -d` 后开机自动恢复。

---

## 隐私与安全

- **仓库不含任何个人信息**：`config.json`、`.env`、`.chrome-profile/`、`data/`、`out/`、`dsh-headless.yml`（私有端点）、日志全部在 `.gitignore` 中。
- **无遥测**：对外流量只有 CEAC、你的视觉模型端点、你的通知渠道。
- **日志脱敏**：案号显示为 `AA******01`，护照号与姓氏不会出现在日志里。
- **状态哈希**：`data/state.json` 只存 `sha256(visaType:caseNumber)[:16]`。
- **验证码图片**保存在 `out/run-*/captcha-*.png` 方便复盘识别质量（只有验证码，不含个人信息）；可用 `output.screenshots: false` 关闭。
- **密钥**放在 `.env`，`config.json` 里用 `${VAR}` 引用。

---

## 常见问题

| 现象 | 处理 |
| --- | --- |
| 页面出现 Sorry, you have been blocked | 可能是出口 IP 被临时封禁，**也可能是 .chrome-profile 这个浏览器 profile 被标记**。先等 30–60 分钟；仍不行就删掉 .chrome-profile/ 用全新 profile（会重新过一次人机验证，之后正常）；或给 rowser.proxy 配置一个干净出口 |
| `未找到可用的 Chrome/Chromium` | 安装 Chrome，或设置 `CHROME_PATH` / `browser.executablePath` |
| 卡在"等待 Cloudflare" | 全新 profile 首次最严格，把窗口切到前台手动点一次复选框；之后会复用 Cookie |
| `Passport Number is required.` / `First 5 Letters of Surname is required.` | NIV 查询必须同时填 `passportNumber` 与 `surname` |
| `Your search did not return any data.` | 案号 / 地点 / 护照 / 姓氏与 DS-160 不一致 |
| 验证码总是被拒 | 换更强的视觉模型；查看 `out/run-*/captcha-*.png` 确认抓图正常；或先 `--solver manual` 验证链路 |
| `未配置视觉模型` | 填 `captcha.api.baseURL` / `model` 并设置密钥环境变量，或用 `--solver manual` |
| 飞书 webhook 失败 | 检查 webhook URL 与机器人是否在群里；飞书错误会返回 `code != 0` |
| Docker 里没收到通知 | 确认 `.env` 存在且 compose 的 `env_file` 生效；看 `docker compose logs` |

---

## 项目结构

```
├── src/
│   ├── cli.js          # 入口：一次性查询 / 监控 / 测试通知 / 生成配置
│   ├── query.js        # 一次完整查询（两种模式共用）
│   ├── browser.js      # 跨平台 Chrome 启动
│   ├── human.js        # 拟人鼠标轨迹与输入
│   ├── ceac.js         # CEAC 页面流程（人机验证、填表、提交）
│   ├── captcha.js      # 验证码抓取 / 刷新 / 输入
│   ├── solvers.js      # dsh → api → manual 识别链
│   ├── model-api.js    # OpenAI / Anthropic 视觉客户端
│   ├── dsh.js          # 可选的 DeepSeek Harness 集成
│   ├── state.js        # 哈希状态与变更检测
│   ├── notify.js       # 通知渠道
│   ├── monitor.js      # 定时监控主循环
│   ├── config.js       # 配置加载与校验
│   └── util.js         # 日志、脱敏、环境变量
├── tests/              # node:test 单测（45 个用例）
├── deploy/             # systemd unit
├── Dockerfile / docker-compose.yml
├── start.cmd / start.ps1 / start.sh
└── dsh-headless.example.yml
```

## 测试

```bash
npm test
```

覆盖：结果页解析（两种排版）、验证码错误 / 查无记录 / 表单校验页、验证码候选提取、拟人轨迹（端点、过冲、单调性、NaN 安全）、状态比对、通知载荷、Chrome 探测与启动参数、环境变量展开、配置校验。

## 许可证

MIT，见 [LICENSE](LICENSE)。
