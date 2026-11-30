#!/usr/bin/env bash
# 一键启动脚本（Linux / macOS）
#   bash start.sh            查询一次
#   bash start.sh --monitor  定时监控
set -euo pipefail
cd "$(dirname "$0")"

NEED_MAJOR=20

if ! command -v node >/dev/null 2>&1; then
  echo "✗ 未安装 Node.js（需要 >= v${NEED_MAJOR}）"
  echo "  安装：https://nodejs.org/ 或"
  echo "  curl -fsSL https://deb.nodesource.com/setup_${NEED_MAJOR}.x | sudo -E bash - && sudo apt install -y nodejs"
  exit 1
fi

MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "${MAJOR}" -lt "${NEED_MAJOR}" ]; then
  echo "✗ Node.js 版本过低：$(node -v)，需要 >= v${NEED_MAJOR}"
  exit 1
fi

# 没有 Chrome/Chromium 时给出安装提示（程序本身也有友好报错）
if ! command -v google-chrome >/dev/null 2>&1 \
   && ! command -v google-chrome-stable >/dev/null 2>&1 \
   && ! command -v chromium >/dev/null 2>&1 \
   && ! command -v chromium-browser >/dev/null 2>&1; then
  echo "⚠ 未检测到 Chrome/Chromium，请先安装（例如：sudo apt install -y chromium），"
  echo "  或设置 CHROME_PATH 指向可执行文件。"
fi

if [ ! -d node_modules ]; then
  echo "→ 安装依赖…"
  npm ci
fi

if [ ! -f .env ]; then
  cp .env.example .env
  echo "→ 已生成 .env（通知渠道密钥可稍后填写）"
fi

if [ ! -f config.json ]; then
  cp config.example.json config.json
  echo "→ 已生成 config.json"
  echo "  请填写 caseNumber（以及 NIV 的 location / passportNumber / surname），然后重新运行"
  exit 2
fi

exec node src/cli.js "$@"
