FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
COPY config ./config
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
COPY scripts/migrate-up.mjs scripts/migrate-and-start.mjs ./scripts/
CMD ["node", "scripts/migrate-and-start.mjs"]
