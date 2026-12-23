# The arena's game server and MCP server: one image, one command each (compose.yaml).
FROM node:24-slim
RUN corepack enable
WORKDIR /app
COPY . .
RUN pnpm --filter @castellan/server... --filter @castellan/mcp... install --prod --frozen-lockfile && mkdir /data && chown node:node /data
ENV NODE_ENV=production
USER node
