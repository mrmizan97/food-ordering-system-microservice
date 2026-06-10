# food-ordering-microservices

A learning project: a food-ordering system built as microservices, from raw fundamentals up.

**Stack:** Express + TypeScript + PostgreSQL + Prisma. Messaging (RabbitMQ) and Docker come in later phases.

## Services

| Service | Port | Owns |
|---|---|---|
| user-service | 4001 | accounts |
| restaurant-service | 4002 | menus, items, prices (later) |
| order-service | 4003 | orders (later) |
| payment-service | 4004 | charges, refunds (later) |
| notification-service | 4005 | notifications (later) |

Each service has its **own database** — services never share tables, only talk over HTTP/messaging.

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
| `foodrush-postgres`         | 5433      | shared instance, one DB per service          |
| `foodrush-user-service`     | 4001      | runs `prisma migrate deploy` on start        |
| `foodrush-restaurant-service` | 4002    | runs `prisma migrate deploy` on start        |
| `foodrush-order-service`    | 4003      | orchestrator — calls user + restaurant over HTTP at create time |
| `foodrush-payment-service`  | 4004      | payments CRUD (event-consumer wiring lands with RabbitMQ in Phase 3) |
| `foodrush-notification-service` | 4005  | notifications CRUD (event-consumer wiring lands with RabbitMQ in Phase 3) |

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

Same as local:
```bash
curl http://localhost:4001/health
```

### Adding more services

Each new service follows the same shape — uncomment its stub block in [docker-compose.yml](docker-compose.yml) once the service has a `Dockerfile` and its database (already pre-created by [infra/postgres/init/01-create-databases.sh](infra/postgres/init/01-create-databases.sh)).
