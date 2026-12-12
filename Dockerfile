# yuque-ai-mcp — 语雀全功能 MCP Server
# 构建阶段：安装依赖并编译 TypeScript
FROM node:20-alpine@sha256:7a4b0a5a5e4a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a AS build
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci
COPY server/ ./
RUN npm run build
# 运行阶段只该带生产依赖：tsc/tsx/@types 留在镜像里白占几十 MB
RUN npm prune --omit=dev

# 运行阶段：仅保留 dist 与生产依赖
FROM node:20-alpine@sha256:7a4b0a5a5e4a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a AS runtime
WORKDIR /app/server
ENV NODE_ENV=production
COPY --from=build /app/server/package.json /app/server/package-lock.json ./
COPY --from=build /app/server/node_modules ./node_modules
COPY --from=build /app/server/dist ./dist
COPY config/config.example.json /app/config/config.json
# 占位 token 仅用于保证容器能启动并响应 MCP introspection（Glama 健康检查用）。
# 真实使用请挂载真实配置：
#   docker run -v $(pwd)/config.json:/app/config/config.json -i yehuoshun/yuque-ai-mcp
# token 为空字符串时 config.ts 会提示"未配置"，不影响容器启动
# 非 root 运行
RUN addgroup -g 1001 -S appgroup && adduser -u 1001 -S appuser -G appgroup
USER appuser
CMD ["node", "dist/index.js"]
