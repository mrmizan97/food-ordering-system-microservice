# Food-Ordering Microservices — System Architecture

A learning project. Goal: understand microservices from raw fundamentals — service
boundaries, data ownership, synchronous vs asynchronous communication, and
distributed consistency — by feeling each problem before adopting the tool that solves it.

---

## 1. Principles

1. **One service = one business capability = one database.** Services never share tables.
2. **Services talk only over the network** — HTTP (synchronous) or events (asynchronous). Never a direct DB read into another service's data.
3. **Cross-service references are by ID only.** `order.customerId` points at a user in the user-service; the order-service stores the id, not the user row.
4. **Build raw first.** Implement gateway, circuit breaker, service registry, etc. by hand before reaching for a library/framework.

---

## 2. Services

| Service | Port | Owns (its DB) | Responsibility |
|---|---|---|---|
| **user-service** | 4001 | `foodrush_users` | accounts, roles, (later) auth |
| **restaurant-service** | 4002 | `foodrush_restaurants` | restaurants, menus, items, prices, availability |
| **order-service** | 4003 | `foodrush_orders` | orders, order items, order status lifecycle (the orchestrator) |
| **payment-service** | 4004 | `foodrush_payments` | charges, refunds (fake provider) |
| **notification-service** | 4005 | `foodrush_notifications` *(or none)* | consumes events, sends fake email/SMS (logs) |
| **api-gateway** | 4000 | — | single public entry point, routes to services *(later phase)* |

All databases live in the **one local PostgreSQL instance** — separate databases enforce the "no shared tables" rule without needing separate servers.

---

## 3. Communication model

### Synchronous (HTTP/REST) — when the caller needs an answer now
- Client → gateway → service for normal CRUD.
- **Order creation** is the key sync flow: the order-service calls
  - `user-service` to validate the customer exists, and
  - `restaurant-service` to fetch current menu-item prices (never trust prices from the client).

### Asynchronous (events via RabbitMQ) — when the caller should not wait
- After an order is created, the order-service **publishes an event** instead of calling payment directly.
- Payment and Notification **subscribe**. This is the core microservices lesson: decoupling via events.

```
Client ──HTTP──> Order ──HTTP──> User        (validate customer)
                      └──HTTP──> Restaurant  (price the items)
Order ──event: order.created──> RabbitMQ ──> Payment
                                          └─> Notification
Payment ──event: payment.succeeded/failed──> RabbitMQ ──> Order, Notification
```

---

## 4. Data models (per service)

### user-service — `foodrush_users`
```
User { id, name, email (unique), phone?, role, passwordHash? (later), createdAt, updatedAt }
Role enum { CUSTOMER, RESTAURANT_OWNER, DELIVERY_AGENT, ADMIN }
```

### restaurant-service — `foodrush_restaurants`
```
Restaurant { id, ownerId (-> User.id), name, address, isOpen, createdAt }
MenuItem   { id, restaurantId (-> Restaurant.id), name, description?, priceCents, isAvailable }
```

### order-service — `foodrush_orders`
```
Order      { id, customerId (-> User.id), restaurantId (-> Restaurant.id), status, totalCents, createdAt }
OrderItem  { id, orderId (-> Order.id), menuItemId, nameSnapshot, priceCentsSnapshot, quantity }
```
> Snapshots: an order stores the name + price **at purchase time** so later menu edits don't rewrite history.

### payment-service — `foodrush_payments`
```
Payment { id, orderId (-> Order.id), amountCents, status, provider, createdAt }
```

### notification-service
```
Notification { id, type, recipient, payload, sentAt }   // optional; can start with console logs only
```

> Money is stored as **integer cents** everywhere — never floats.

---

## 5. Event contract (async)

| Event | Published by | Consumed by | Effect |
|---|---|---|---|
| `order.created` | order | payment, notification | payment starts a charge; notification tells the customer "order received" |
| `payment.succeeded` | payment | order, notification | order → `CONFIRMED`; notify customer |
| `payment.failed` | payment | order, notification | order → `CANCELLED`; notify customer |
| `order.confirmed` | order | notification (restaurant) | tell the restaurant to start cooking |

---

## 6. Order lifecycle (state machine)

```
PENDING ──> AWAITING_PAYMENT ──payment.succeeded──> CONFIRMED ──> PREPARING ──> OUT_FOR_DELIVERY ──> DELIVERED
                  │
                  └──payment.failed──> CANCELLED
```
This is where the **Saga pattern** is learned: there is no global DB transaction across services; the order-service compensates (cancels) when it hears `payment.failed`.

---

## 7. Tech stack

- **Runtime/API:** Node.js, Express, TypeScript
- **DB:** PostgreSQL (one local instance, one database per service)
- **ORM:** Prisma (with `log: ['query']` on, so the SQL stays visible)
- **Messaging:** RabbitMQ *(Phase 3+)*
- **Validation:** hand-written first, then zod
- **Containers:** Docker Compose *(final phase)*
- **Dev runner:** tsx (watch mode)

---

## 8. Folder structure

```
food-ordering-microservices/
├─ docs/
│  └─ ARCHITECTURE.md          <- this file
├─ services/
│  ├─ user-service/            <- Phase 0 (in progress)
│  ├─ restaurant-service/      <- Phase 1
│  ├─ order-service/           <- Phase 1
│  ├─ payment-service/         <- Phase 3
│  └─ notification-service/    <- Phase 3
├─ gateway/                    <- Phase 5
├─ docker-compose.yml          <- final phase
└─ README.md
```
Each service is fully self-contained: its own `package.json`, `tsconfig.json`, `prisma/`, `.env`.

---

## 9. Build roadmap

| Phase | Deliverable | New concept learned |
|---|---|---|
| **0** | user-service (CRUD, Postgres, Prisma) | a single raw service, ORM, migrations |
| **1** | restaurant-service + order-service; order calls user & restaurant over HTTP | service-to-service sync calls |
| **2** | kill a dependency mid-order | timeouts, retries, circuit breaker (hand-built) |
| **3** | RabbitMQ; `order.created` → payment, notification | async / event-driven messaging |
| **4** | `payment.failed` → cancel order | saga, eventual consistency |
| **5** | api-gateway, service discovery, correlation-id tracing, central logs | cross-cutting concerns |
| **6** | Dockerfile per service + docker-compose | containerization |

**Current position:** Phase 0 — user-service scaffolded; first API (Users CRUD) built and ready to run.

---

## 10. Open decisions

- **Auth:** start with `role` only (no passwords/JWT) to keep Phase 0 simple, add real auth later? *(recommended)*
- **Delivery:** model delivery as a `role` on User for now, or a separate delivery-service later?
- **Notification DB:** start with console logs (no DB) and add a table only if needed? *(recommended)*
