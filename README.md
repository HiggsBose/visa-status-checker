# visa-status-checker

**Check your U.S. visa (CEAC) status like a human — with a real browser, human-like mouse movement, vision-model captcha reading, and scheduled monitoring with push notifications.**

[![test](https://github.com/HiggsBose/visa-status-checker/actions/workflows/test.yml/badge.svg)](https://github.com/HiggsBose/visa-status-checker/actions/workflows/test.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

> 中文说明见 [README.zh-CN.md](README.zh-CN.md)

---

## ⚠️ Disclaimer

- This tool is for **checking your own (or an explicitly authorized applicant's) visa status**. It is a personal-use side project.
- It does **not** bypass any security mechanism, does **not** use paid captcha-solving services, and does **not** do bulk scraping: it simply automates what a person does — open the page, fill the form, read the image code, click submit.
- Please respect the [CEAC terms of use](https://ceac.state.gov/) and local laws. **Do not** use it to query other people's information or to hammer the site.
- Not affiliated with the U.S. Department of State.
- The author is not responsible for any consequences of misuse.

---

## Features

- **Real browser, real behaviour**: headed Chrome (or Chromium on Linux/Docker) with a persistent profile, randomized pacing, human-like mouse paths (Bézier curve + minimum-jerk speed profile + jitter + overshoot correction).
- **Cloudflare human-verification handling**: wait for the real browser to pass automatically; if a checkbox appears, click it with a human-like trajectory; fall back to a manual click in the visible window.
- **Captcha recognition** via any vision model (OpenAI-compatible or Anthropic Messages protocol), or via a local [DeepSeek Harness](https://github.com/deepseek-ai) agent if you have one. Wrong codes are auto-detected and retried with a fresh captcha. No vision model? It falls back to typing the code yourself.
- **Scheduled monitoring**: jittered interval (default every 4h ± 1h, never below 1h), status diffing, and notifications only when something actually changed.
- **Notifications**: Feishu/Lark, Telegram, ntfy, email (SMTP), generic webhook, Bark, console.
- **Cross-platform**: Windows, macOS, Linux, Docker. One-click start scripts for each.
- **Privacy-first**: no personal data in the repo, masked logs, hashed state, secrets in `.env`.

---

## How it works

```
┌────────────┐   headed Chrome      ┌──────────────────────────────┐
│ src/cli.js │ ───────────────────▶ │ CEAC Status.aspx              │
└─────┬──────┘   persistent profile  │ 1) wait/click Cloudflare      │
      │                              │ 2) fill visa type/location    │
      │                              │ 3) captcha → screenshot       │
      │                              └───────┬──────────────────────┘
      │                                      │
      │        ┌─────────────────────────────▼──────────────────┐
      └───────▶│ captcha solver chain                            │
               │  1. vision model (OpenAI / Anthropic / DSH)     │
               │  2. manual input (headed only)                  │
               └─────────────────────────────┬──────────────────┘
                                             │ code
               ┌─────────────────────────────▼──────────────────┐
               │ type code → click Submit → parse result page   │
               │ wrong code? refresh & retry (up to 8 attempts) │
               └─────────────────────────────┬──────────────────┘
                                             │ fields
        (monitor mode) ┌─────────────────────▼──────────────────┐
                       │ compare with data/state.json → notify   │
                       └────────────────────────────────────────┘
```

- **Persistent Chrome profile** (`.chrome-profile/`): keeps Cloudflare clearance cookies, so subsequent runs usually pass immediately.
- **State file** stores a **SHA-256 hash** of the case number plus masked ID — never the full case number, passport number or surname.
- **Logs** mask the case number (`AA******01`).

---

## Requirements

| Dependency | Notes |
| --- | --- |
| Node.js ≥ 20 | no build step needed |
| Google Chrome (or Chromium) | Windows/macOS: install Chrome. Linux: `apt install chromium`. Docker: bundled. |
| Vision model (**optional**) | Only needed for fully automatic captcha reading. Any OpenAI-compatible or Anthropic Messages endpoint with image input works. Without it, you can type the captcha manually in the visible browser window. |

---

## Quick start

### Windows

```powershell
git clone https://github.com/HiggsBose/visa-status-checker.git
cd visa-status-checker
.\start.cmd          # first run creates config.json / .env
```

Fill `config.json`, then run again:

```powershell
.\start.cmd
.\start.cmd --monitor      # keep running and notify on changes
```

### Linux / macOS

```bash
git clone https://github.com/HiggsBose/visa-status-checker.git
cd visa-status-checker
cp config.example.json config.json   # fill in your case info
cp .env.example .env                 # optional: notification keys
npm ci
npm start                            # one-shot
npm run monitor                      # scheduled monitoring
```

On a headless server, run Chrome through Xvfb so it behaves like a normal browser:

```bash
sudo apt install -y chromium xvfb
xvfb-run -a --server-args="-screen 0 1440x900x24" node src/cli.js --monitor
```

### Docker (recommended for servers)

```bash
git clone https://github.com/HiggsBose/visa-status-checker.git
cd visa-status-checker
cp config.example.json config.json   # fill in your case info
cp .env.example .env                 # fill in channel secrets
docker compose up -d --build
docker compose logs -f
```

The image contains Chromium + Xvfb and runs in headed mode inside the container. **Docker cannot fall back to manual captcha input**, so configure a vision model (`captcha.api`) if you want it fully automatic.

One-shot inside Docker:

```bash
docker compose run --rm visa-status-checker node src/cli.js
```

---

## Configuration

`config.json` (copy from `config.example.json`):

### Query target

| Field | Description |
| --- | --- |
| `visaType` | `NIV` (non-immigrant, default) or `IV` (immigrant) |
| `location` | **NIV required**; must match the dropdown text, e.g. `"CHINA, BEIJING"` |
| `caseNumber` | NIV: Application ID (`AA…`, 10 chars). IV: Case Number like `MTL1999626025` |
| `passportNumber` | **NIV required** (CEAC says *Passport Number is required.*) |
| `surname` | **NIV required**: first 5 letters (CEAC says *First 5 Letters of Surname is required.*) |

For IV cases completed before 2022-01-01, CEAC asks you to put `NA` into passport and surname fields.

### Browser

| Field | Description |
| --- | --- |
| `headless` | Keep `false` — headed mode passes Cloudflare far more reliably and allows manual fallback |
| `channel` | `""` = auto-detect; or `chrome` / `msedge` |
| `executablePath` | Explicit Chrome path (Linux/Docker) |
| `userDataDir` | Persistent profile directory (default `.chrome-profile`) |
| `noSandbox` | `true` in Docker/root (or set `VISA_NO_SANDBOX=1`) |
| `disableDevShm` | `true` in Docker (or set `VISA_DISABLE_DEV_SHM=1`) |
| `hiddenDesktop` | **Windows only**: run headed Chrome on a hidden desktop — no visible window, but still a real headed browser (no virtual-display driver needed) |
| `hiddenDesktopPort` | CDP debug port for hidden-desktop mode (default 19222) |
| proxy | Optional HTTP proxy, e.g. http://127.0.0.1:7897. Playwright-launched Chrome may bypass the system proxy; set this to share your daily browser's egress IP |

### Captcha

| Field | Description |
| --- | --- |
| `solver` | `auto` (dsh → api → manual) · `dsh` · `api` · `manual` |
| `maxAttempts` | Retries when a captcha is rejected (default 8) |
| `minLength` / `maxLength` | Accepted code length (default 4–6, matches CEAC's BotDetect) |
| `api.type` | `auto` · `openai` · `anthropic` |
| `api.baseURL` / `api.model` | Vision endpoint and model id |
| `api.apiKeyEnv` | Name of the env var holding the API key (default `VISION_API_KEY`) |
| `dsh.*` | Optional DeepSeek Harness agent integration |

### Monitor

| Field | Description |
| --- | --- |
| `intervalMinutes` / `jitterMinutes` | Base interval ± random jitter (default 60 ± 5) |
| `minIntervalMinutes` | Hard floor (default 30) — please don't go lower |
| `maxRuns` | `0` = run forever |
| `notifyOnFirstRun` | Send the full status on the very first query (default true) |
| `notifyOnFailure` / `failureNotifyEvery` | Notify after N consecutive failures (off by default) |
| `changeReminderMinutes` | Re-send a reminder N minutes after a change (default 5, 0 = off) |
| `dailySummaryTime` / `timeZone` | Daily summary time & timezone (default 22:00 / Asia/Shanghai) |
| `startupDelayMinutes` | Cooldown before the first query (default 0; e.g. 120 after a Cloudflare block) |
| `blockBackoffMaxMinutes` | Max backoff when a Cloudflare block is detected (default 360, doubling each time) |
| `statusFields` | Fields compared for changes |
| `stateFile` / `summaryStatsFile` | State file and period-stats file locations |

### Notify channels

`notify.channels` is a list; only `enabled: true` channels are used.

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

**Which channel should you use?**

| Channel | Best for | Setup |
| --- | --- | --- |
| **Feishu / Lark bot** | If you live in Lark (like me) — instant mobile push, no extra app | Group chat → Settings → Bots → Custom bot → copy webhook. Put it in `.env` as `FEISHU_WEBHOOK` |
| **Feishu CLI (`lark-cli`)** | If you already use the official Feishu CLI — no webhook/group needed, sends a DM directly | `npm i -g @larksuite/cli && lark-cli auth login`, then set `"type": "lark-cli"` with your `userId` (open_id). Works with bot identity out of the box |
| **Telegram bot** | Public project users, anywhere | Talk to @BotFather → token; get your `chat_id` (e.g. via @userinfobot) |
| **ntfy** | Zero-account, open-source friendly | Pick a topic on `ntfy.sh`, install the app, subscribe |
| **Email** | Universal fallback | SMTP credentials (QQ/163 need an app password) |
| **Generic webhook** | Your own automation / n8n / Slack relay | Any URL receiving JSON |

If multiple channels are enabled, all of them get the notification (a failing channel doesn't block the others).

Test the configuration:

```bash
node src/cli.js --notify-test
```

### Environment variables

Secrets live in `.env` (gitignored):

```ini
VISION_API_KEY=sk-...        # vision model key used by captcha.api
FEISHU_WEBHOOK=https://open.feishu.cn/open-apis/bot/v2/hook/...
TELEGRAM_BOT_TOKEN=...
SMTP_PASS=...
```

You can also override the query target without touching the config file (handy for containers):

```bash
VISA_TYPE=NIV VISA_CASE_NUMBER=AA00XXXXXX VISA_PASSPORT=E12345678 VISA_SURNAME=ZHANG npm start
```

---

## Captcha recognition

The solver chain (`captcha.solver: "auto"`) is:

1. **`dsh`** — if a DeepSeek Harness CLI is installed, run a one-shot headless agent that reads the captcha image (`read_image`) and replies with the characters. Requires `dsh-headless.yml` pointing at an Anthropic-Messages-compatible endpoint.
2. **`api`** — send the captcha image to any vision model. Supports both protocols:
   - **OpenAI-compatible** (`POST /chat/completions` with `image_url` data URL): OpenAI, Azure OpenAI, Ollama, vLLM, most gateways.
   - **Anthropic Messages** (`POST /messages` with base64 image): Anthropic, and DeepSeek's internal proxy.
3. **`manual`** — print the captcha path and ask you to type it (headed mode only).

If a returned code has an implausible length or is rejected by CEAC, the tool refreshes the captcha and tries again.

Example: OpenAI-compatible endpoint

```json
"captcha": {
  "solver": "api",
  "api": {
    "type": "openai",
    "baseURL": "https://api.openai.com/v1",
    "model": "gpt-4o-mini",
    "apiKeyEnv": "VISION_API_KEY"
  }
}
```

Example: local Ollama (no key needed)

```json
"captcha": {
  "solver": "api",
  "api": { "type": "openai", "baseURL": "http://127.0.0.1:11434/v1", "model": "qwen2.5vl:7b", "apiKeyEnv": "VISION_API_KEY" }
}
```

> Captcha OCR is never perfect. The tool validates the length, submits, detects rejection, refreshes and retries — exactly like a human would.

---

## Monitoring

```bash
# run forever, notify on changes
node src/cli.js --monitor

# one round (useful for cron / systemd timers)
node src/cli.js --monitor --once

# custom cadence
node src/cli.js --monitor --interval 240 --jitter 60 --max-runs 12

# check the timing report (days until Issued)
node src/cli.js --report
node src/cli.js --summary-now   # send a period summary now (and reset it)
```

What happens each round:

1. Run one query (fresh captcha each time).
2. Parse `Status`, `StatusDetails`, `Case Last Updated`.
3. Compare with `data/state.json`.
4. Notify rules:
   - **First query**: send the full status (`[美签初始状态]`);
   - **No change**: send nothing;
   - **Changed**: send the newest status immediately (`[美签状态变更]`), then send a reminder `changeReminderMinutes` (default 5) minutes later (`[美签状态提醒]`);
   - **Every day at `summaryTimes` (default 10:30 and 22:00)**: send a summary covering the period since the previous summary (query count, status distribution, failures). The period resets after each summary.
5. Sleep for `intervalMinutes ± jitterMinutes`.

The state file looks like:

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

No full case number, passport number or surname is written to disk.

### Timing & report

The tool automatically tracks the number of days until `Issued`:

- **Day 1 = the day the program first ran** (by default);
- Or set `tracking.interviewDate` (`YYYY-MM-DD`) in `config.json` to use the interview date as day 1 (it also re-bases automatically if you add it later);
- Each query records the day's status; the **first time `Issued` is observed**:
  - a Markdown report is generated at `data/tracking-report.md`;
  - a `[美签计时]` notification is sent with **Refused → Issued days** and days from the start;
- Check anytime: `node src/cli.js --report` (`--json` for machine-readable output);
- The daily summary includes a "timing: day N" line.

| Field | Description |
| --- | --- |
| `tracking.enabled` | Enable timing (default true) |
| `tracking.interviewDate` | Manual interview date `YYYY-MM-DD`; empty = first run day is day 1 |
| `tracking.refusedStatuses` / `issuedStatuses` | Status texts that start/finish timing (default `Refused` / `Issued`) |
| `tracking.file` / `reportFile` | Where to store timing data and the Issued report |

---

## Running as a service

### systemd (Linux)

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

The unit runs `xvfb-run … node src/cli.js --monitor` as an unprivileged user.

### Docker

`docker-compose.yml` already sets `restart: unless-stopped`, so `docker compose up -d` survives reboots (as long as Docker starts on boot).

---

## Privacy & security

- **Nothing personal is committed.** `.gitignore` excludes `config.json`, `.env`, `.chrome-profile/`, `data/`, `out/`, `dsh-headless.yml` (private endpoints), and all logs.
- **No telemetry.** The only outbound traffic is CEAC, your vision-model endpoint, and your notification channels.
- **Logs are masked**: case numbers appear as `AA******01`; the passport number and surname never appear in logs.
- **State is hashed**: `data/state.json` stores `sha256(visaType:caseNumber)[:16]`.
- **Captcha images** are saved to `out/run-*/captcha-*.png` so you can audit recognition quality — they contain only the captcha, no personal data. You can disable this with `output.screenshots: false`.
- **Secrets** live in `.env` and are referenced from `config.json` via `${VAR}`.

If you fork this project, keep the same defaults: don't commit `config.json`, `.env`, `out/`, `data/`.

---

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| Sorry, you have been blocked page | Could be a temporary IP block **or the .chrome-profile browser profile being flagged**. Wait 30–60 minutes first; if it persists, delete .chrome-profile/ and use a fresh profile (it passes the human check once), or set rowser.proxy to a clean egress |
| `未找到可用的 Chrome/Chromium` | Install Chrome, or set `CHROME_PATH` / `browser.executablePath` |
| Stuck on "waiting for Cloudflare" | First run on a fresh profile is strictest — let the window come to front and click the checkbox manually; later runs reuse cookies |
| `Passport Number is required.` / `First 5 Letters of Surname is required.` | NIV queries need both `passportNumber` and `surname` |
| `Your search did not return any data.` | Case number / location / passport / surname doesn't match the DS-160 data |
| Captcha rejected repeatedly | Try `--solver api` with a better vision model; check `out/run-*/captcha-*.png` |
| `未配置视觉模型` | Fill `captcha.api.baseURL` / `model` and set the key env var, or run with `--solver manual` |
| Feishu webhook fails | Check the webhook URL and that the bot is in the group; Feishu returns `code != 0` on errors |
| Docker: notifications not sent | Make sure `.env` exists and `env_file` is present; `docker compose logs` shows channel errors |

---

## Project structure

```
├── src/
│   ├── cli.js          # CLI: one-shot / monitor / notify-test / init
│   ├── query.js        # one full query (used by both modes)
│   ├── browser.js      # cross-platform Chrome launch
│   ├── human.js        # human-like mouse trajectories & typing
│   ├── ceac.js         # CEAC page flow (Cloudflare, form, submit)
│   ├── captcha.js      # captcha capture / refresh / typing
│   ├── solvers.js      # dsh → api → manual solver chain
│   ├── model-api.js    # OpenAI / Anthropic vision clients
│   ├── dsh.js          # optional DeepSeek Harness integration
│   ├── state.js        # hashed state + change detection
│   ├── notify.js       # notification channels
│   ├── monitor.js      # scheduled monitor loop
│   ├── config.js       # config loading & validation
│   └── util.js         # logging, masking, env helpers
├── tests/              # node:test unit tests (45 cases)
├── deploy/             # systemd unit
├── Dockerfile / docker-compose.yml
├── start.cmd / start.ps1 / start.sh
└── dsh-headless.example.yml
```

## Testing

```bash
npm test
```

Covers: result-page parsing (two layouts), captcha error / not-found / validation pages, captcha candidate extraction, human mouse trajectory (endpoints, overshoot, monotonic speed, NaN safety), status diffing, notification payloads, Chrome detection & launch options, env expansion, config validation.

## License

MIT — see [LICENSE](LICENSE).
