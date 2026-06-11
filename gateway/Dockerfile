# multi-stage build: compile TypeScript, ship a slim runtime. No Prisma here — the gateway is stateless.
FROM node:20-alpine AS build
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src

RUN npm run build


FROM node:20-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY package*.json ./
RUN npm ci --omit=dev

COPY --from=build /app/dist ./dist
COPY services.json ./

EXPOSE 4000

CMD ["node", "dist/server.js"]
