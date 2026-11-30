# syntax=docker/dockerfile:1
# 美签状态查询 / 监控 —— 服务器版镜像
#
# 设计要点：
#  - 内置 chromium + Xvfb：以"有头"模式运行，Cloudflare 通过率更高
#  - 容器内以 root 运行，避免 bind mount 的属主问题（Chromium 使用 --no-sandbox）
#  - 配置 / 数据 / 输出 / 浏览器 profile 都通过 volume 挂载
FROM node:24-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    NODE_ENV=production \
    TZ=Asia/Shanghai

RUN apt-get update && apt-get install -y --no-install-recommends \
      chromium \
      fonts-liberation \
      fonts-noto-color-emoji \
      ca-certificates \
      tini \
      xvfb \
      xauth \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY . .

# 运行时目录（通常被 volume 覆盖）
RUN mkdir -p /app/data /app/out /app/.chrome-profile

# 说明：容器内以 root 运行，这样 ./config.json、./data、./out、./chrome-profile
# 这类 bind mount 目录不会出现宿主机属主与容器用户不一致导致的写入失败。
# Chromium 通过 --no-sandbox 启动（见下方 ENV），仅限容器内使用。
ENV VISA_NO_SANDBOX=1 \
    VISA_DISABLE_DEV_SHM=1

ENTRYPOINT ["/usr/bin/tini", "--"]
# 默认：有头模式在 Xvfb 中运行定时监控
CMD ["xvfb-run", "-a", "--server-args=-screen 0 1440x900x24", "node", "src/cli.js", "--monitor"]
