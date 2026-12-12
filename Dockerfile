# yuque-ai-mcp — 语雀全功能 MCP Server
# 构建阶段：安装依赖并编译 TypeScript
FROM node:20-alpine@sha256:fb4cd12c85ee03686f6af5362a0b0d56d50c58a04632e6c0fb8363f609372293 AS build
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci
COPY server/ ./
RUN npm run build
# 运行阶段只该带生产依赖：tsc/tsx/@types 留在镜像里白占几十 MB
RUN npm prune --omit=dev

# 运行阶段：仅保留 dist 与生产依赖
FROM node:20-alpine@sha256:fb4cd12c85ee03686f6af5362a0b0d56d50c58a04632e6c0fb8363f609372293 AS runtime
WORKDIR /app/server
ENV NODE_ENV=production
COPY --from=build /app/server/package.json /app/server/package-lock.json ./
COPY --from=build /app/server/node_modules ./node_modules
COPY --from=build /app/server/dist ./dist
COPY config/config.example.json /app/config/config.json
# 占位 token 仅用于保证容器能启动并响应 MCP introspection（Glama 健康检查用）。
# 真实使用请挂载真实配置：
#   docker run -v $(pwd)/config.json:/app/config/config.json -i yehuoshun/yuque-ai-mcp
RUN sed -i 's/在此填入语雀 API Token/docker-placeholder-token/' /app/config/config.json
# 非 root 运行；保留导出目录与挂载配置的写权限
RUN addgroup -g 1001 -S appgroup \
    && adduser -u 1001 -S appuser -G appgroup \
    && chown -R appuser:appgroup /app/server /app/config
USER appuser
CMD ["node", "dist/index.js"]
