FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
COPY config ./config
RUN npm run build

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
