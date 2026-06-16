# food-ordering-microservices

A learning project: a food-ordering system built as microservices, from raw fundamentals up.

**Stack:** Express + TypeScript + PostgreSQL + Prisma + RabbitMQ + Docker Compose, fronted by a hand-rolled API gateway with JWT edge authentication.

## Services

| Service | Port | Owns |
|---|---|---|
| api-gateway | 4000 | the **only public ingress**; verifies JWTs at the edge, forwards `x-user-id` / `x-user-role` downstream, strips spoofed identity headers, rate-limits abuse |
| user-service | 4001 | accounts, auth (`/auth/register`, `/auth/login`), `/users/me` |
| restaurant-service | 4002 | restaurants, menus, items, prices, availability |
| order-service | 4003 | orders, items, status lifecycle (the saga orchestrator) |
| payment-service | 4004 | charges, refunds — fake provider with random failures, drives saga compensation |
| notification-service | 4005 | inbound event consumer → notification rows (no real email/SMS yet) |

Each service has its **own database** — services never share tables, only talk over HTTP and RabbitMQ events. All five domain services are compose-network-only since Phase 7; clients reach them through the gateway on `:4000`.

## Where the project is

**Phases 0–9 complete** (raw service → cross-service sync → resilience → events → saga → gateway → docker → edge auth → RBAC/rate-limit → outbox + idempotency). The active engineering-skill roadmap is now **all green**:

| Phase | Theme | Status |
|---|---|---|
| **8** | Authorization (RBAC + ownership + gateway rate-limit) | ✅ done |
| **9** | Outbox + idempotent consumers + idempotency keys (the patterns, not real Stripe) | ✅ done |
| **17a** | Observability — structured logs (Loki + Promtail + Grafana) | ✅ done |
| **17b** | Observability — metrics (Prometheus + RED dashboard) | ✅ done |
| **17c** | Observability — distributed traces (OpenTelemetry + Tempo) | ✅ done |

These were picked because each teaches a pattern that doesn't depend on the food-ordering domain — they transfer to any backend system. With observability complete, the unblocked next sessions are queued items: **12** delivery-service, **13** search-service (CQRS), **19** live tracking, **20** audit + secrets + backups. The full target-architecture plan for a "Foodpanda-like" marketplace is in [docs/ARCHITECTURE.md §9b](docs/ARCHITECTURE.md). The skill-only ordering and trade-offs are in §9b.8.

## Run a service (manual, local Postgres)

Each service follows the same pattern. Example for the user-service:

```bash
cd services/user-service
npm install
# 1) edit .env -> set your local postgres password
# 2) create tables (Prisma creates the DB if it doesn't exist):
npx prisma migrate dev --name init
# 3) start the service:
npm run dev
```

Service runs at http://localhost:4001. The restaurant-service (4002) and order-service (4003) follow the same three steps in their own folders.

> **Cross-service note (order-service):** order creation calls user-service + restaurant-service over HTTP, so both must be running before you POST `/orders`. The dependency URLs are set in `services/order-service/.env`.

## Run everything with Docker

One Postgres container with one database per service + one container per service. Host port `5433` is mapped to Postgres so it never collides with a local Postgres on `5432`.

```bash
docker compose up --build
```

What boots:

| Container                   | Host port | Notes                                        |
|-----------------------------|-----------|----------------------------------------------|
| `foodrush-api-gateway`      | 4000      | **the only application ingress** — verifies the JWT, forwards `x-user-id`/`x-user-role` |
| `foodrush-postgres`         | 5433      | shared instance, one DB per service          |
| `foodrush-rabbitmq`         | 5672 / 15672 | broker + management UI (guest/guest)      |
| `foodrush-user-service`     | —         | compose-network only (Phase 7); `prisma migrate deploy` on start; issues JWTs via `/auth/*` |
| `foodrush-restaurant-service` | —       | compose-network only; `prisma migrate deploy` on start |
| `foodrush-order-service`    | —         | compose-network only; orchestrator — calls user + restaurant over HTTP at create time |
| `foodrush-payment-service`  | —         | compose-network only; consumes `order.created`, publishes payment events |
| `foodrush-notification-service` | —     | compose-network only; consumes all events into notification rows |
| `foodrush-loki`             | 3100      | Phase 17a — log store (scraped from container stdout by `foodrush-promtail`) |
| `foodrush-promtail`         | —         | Phase 17a — docker-socket SD; ships JSON Pino logs to Loki |
| `foodrush-prometheus`       | 9090      | Phase 17b — scrapes `/metrics` on every service every 5s (15d retention)     |
| `foodrush-tempo`            | 3200 / 4317 / 4318 | Phase 17c — OTLP trace ingest (HTTP :4318, gRPC :4317) + Tempo HTTP API :3200 |
| `foodrush-grafana`          | 3000      | Phase 17a/b/c — Loki + Prometheus + Tempo all pre-provisioned (anonymous admin) |

Services publish **no host ports** since Phase 7 — clients can only enter through the gateway on `:4000`, which is what lets downstream services trust the gateway-minted identity headers.

> **One-time prerequisite — generate the initial migration.**
> The container runs `prisma migrate deploy`, which only *replays* migrations from `services/user-service/prisma/migrations/`. That folder is empty in a fresh clone, so you must create the first migration ONCE on the host before the first `docker compose up`:
> ```bash
> cd services/user-service
> npm install
> npx prisma migrate dev --name init   # writes prisma/migrations/<timestamp>_init/
> ```
> Commit the generated folder. After that, every `docker compose up --build` is hands-off.

### Common docker commands

```bash
docker compose up --build          # build + start everything in the foreground
docker compose up -d               # detached
docker compose logs -f user-service
docker compose ps
docker compose down                # stop, keep the DB volume
docker compose down -v             # stop AND wipe the postgres volume (resets data)
```

### Hitting the API through Docker

Everything goes through the gateway on `:4000`. Register (or log in) to get a token, then send it as a Bearer header:

```bash
# public — how you get a token in the first place
curl -X POST http://localhost:4000/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"name":"Mizan","email":"mizan@test.com","password":"super-secret-1"}'

# everything else requires the token
TOKEN=...   # from the register/login response
curl http://localhost:4000/users -H "Authorization: Bearer $TOKEN"

# the gateway's own health stays public
curl http://localhost:4000/health
```

### Adding more services

Each new service follows the same shape — uncomment its stub block in [docker-compose.yml](docker-compose.yml) once the service has a `Dockerfile` and its database (already pre-created by [infra/postgres/init/01-create-databases.sh](infra/postgres/init/01-create-databases.sh)).
