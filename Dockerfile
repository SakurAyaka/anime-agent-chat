FROM node:24-alpine AS workspace
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json .npmrc ./
COPY apps ./apps
COPY packages ./packages
ENV DATABASE_URL=postgresql://build:build@localhost:5432/build
RUN pnpm install --frozen-lockfile
RUN pnpm db:generate
RUN pnpm build

FROM workspace AS api
ENV NODE_ENV=production
EXPOSE 3001
CMD ["sh", "-c", "pnpm --filter api prisma:deploy && node apps/api/dist/main.js"]

FROM workspace AS web
ENV NODE_ENV=production
EXPOSE 3000
CMD ["pnpm", "--filter", "web", "start"]

FROM workspace AS worker
ENV NODE_ENV=production
CMD ["node", "apps/worker/dist/main.js"]