FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
COPY config ./config
# 部署阻塞热修（task-68 回归）：build = `tsc && node scripts/copy-erp-assets.mjs`，
# 构建阶段必须带上 scripts/，否则容器内 npm run build 报
# `Cannot find module '/app/scripts/copy-erp-assets.mjs'`。整目录复制，避免后续再漏脚本。
COPY scripts ./scripts
# EAAGP-PHASE2-P0 / task-68：build = tsc + 复制 src/integrations/erp-assets/** → dist/integrations/erp-assets/**。
RUN npm run build
# 硬门禁：非 TS 的 Ontology/Skill 资产必须随 dist 打包（缺资产时运行期 ERP_CONFIG_INVALID）。
RUN test -s dist/integrations/erp-assets/ontology.erp-kitting.yaml \
 && test -s dist/integrations/erp-assets/skill.erp-kitting.md
# task-68：MCP stdio 入口也必须产出（DSH/本地以子进程方式拉起）。
RUN test -s dist/integrations/erp-mcp-stdio.js

FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY --from=build /app/config ./config
COPY public ./public
COPY db ./db
# 运行期只需迁移脚本：erp-assets 已在 build 阶段复制进 dist，`scripts/copy-erp-assets.mjs`
# 是构建期工具，运行时不需要（也不依赖它）。
COPY scripts/migrate-up.mjs scripts/migrate-and-start.mjs ./scripts/
CMD ["node", "scripts/migrate-and-start.mjs"]
