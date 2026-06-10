# multi-stage build: build TypeScript + generate Prisma client, then ship a slim runtime.
FROM node:20-alpine AS build
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY tsconfig.json ./
COPY prisma ./prisma
COPY src ./src

RUN npx prisma generate && npm run build


FROM node:20-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

# Prisma's query engine on alpine needs OpenSSL + libc6-compat (musl ↔ glibc shim)
RUN apk add --no-cache openssl libc6-compat

COPY package*.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma ./prisma

EXPOSE 4005

# apply pending migrations, then start. `migrate deploy` is the prod-safe variant —
# it never prompts and never drifts the schema; it only replays committed migrations.
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/server.js"]
