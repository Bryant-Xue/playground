# ---------------------------------------------------------------------------
# Bluff Cards 生产镜像（多阶段构建）
#
# 阶段 1：安装依赖并构建 shared / server / client 三个包
# 阶段 2：只保留运行时依赖与构建产物，镜像尽量小
# ---------------------------------------------------------------------------

# ------------------------------- 构建阶段 ----------------------------------
FROM node:22-alpine AS builder

WORKDIR /app

# 先只拷贝清单文件，最大化利用 Docker 层缓存
COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/server/package.json ./packages/server/
COPY packages/client/package.json ./packages/client/

# 用 ci 保证依赖版本与 lock 文件完全一致
RUN npm ci

# 再拷贝源码进行构建
COPY tsconfig.base.json ./
COPY packages ./packages
RUN npm run build

# 去掉 devDependencies，只留下运行时需要的包
RUN npm prune --omit=dev


# ------------------------------- 运行阶段 ----------------------------------
FROM node:22-alpine AS runtime

WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    SERVE_CLIENT_DIR=/app/public

# 时区与字符集（日志时间更易读）
RUN apk add --no-cache tzdata && \
    addgroup -S app && adduser -S app -G app

# 运行时依赖
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json

# 构建产物
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=builder /app/packages/server/dist ./packages/server/dist
COPY --from=builder /app/packages/server/package.json ./packages/server/package.json
COPY --from=builder /app/packages/client/dist ./public

# 以非 root 用户运行
USER app
EXPOSE 3000

# 健康检查：/healthz 返回服务端时间与房间数
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "packages/server/dist/index.js"]
