FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY railway/package*.json ./
RUN npm ci --no-fund --no-audit
COPY railway/ ./
RUN npm run build && npm test && npm prune --omit=dev --no-audit --no-fund

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/web/catalog.ts ./web/catalog.ts
COPY --from=build /app/server ./server
COPY --from=build /app/dist ./dist
CMD ["node","server/index.mjs"]
