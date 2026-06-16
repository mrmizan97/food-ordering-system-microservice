// integration tests for the HTTP layer with prisma + upstream clients mocked — no
// network or database touched. Mirrors the structure of user-service/test/users.test.ts.

import request from 'supertest'
import type { Test as SupertestTest } from 'supertest'
import { Prisma } from '@prisma/client'

// helper for tests that need the gateway's identity headers — controllers enforce authz
// off x-user-id/x-user-role, so a vanilla request would 401. The default below makes the
// caller the same customer (id=1) as the order fixtures so happy-path tests just work;
// authz-specific tests override the role and id.
type Role = 'CUSTOMER' | 'RESTAURANT_OWNER' | 'DELIVERY_AGENT' | 'ADMIN'
const authed = (req: SupertestTest, id = 1, role: Role = 'CUSTOMER') =>
  req.set('x-user-id', String(id)).set('x-user-role', role)

// Phase 9 — prisma.$transaction is now used by orders.service.create and the saga.
// The mock runs the callback with our existing mocked client so per-op asserts still work.
jest.mock('../src/config/db', () => {
  // explicit type — prisma references itself in $transaction's mock impl,
  // so TS needs the hint to break the recursive inference.
  const prisma: Record<string, unknown> = {
    order: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    outboxEvent: { create: jest.fn() },
    idempotencyKey: { findUnique: jest.fn(), create: jest.fn() },
    processedEvent: { create: jest.fn() },
    rating: { create: jest.fn(), findUnique: jest.fn() },
    $queryRaw: jest.fn(),
    $disconnect: jest.fn(),
  }
  prisma.$transaction = jest.fn((cb: (tx: unknown) => Promise<unknown>) => cb(prisma))
  return { prisma }
})

jest.mock('../src/clients/user-service.client', () => ({
  userServiceClient: { getUser: jest.fn() },
}))

jest.mock('../src/clients/restaurant-service.client', () => ({
  restaurantServiceClient: {
    getRestaurant: jest.fn(),
    getMenuItem: jest.fn(),
  },
}))

// Phase 9 — publishing is no longer fire-and-forget; the service enqueues into
// the outbox, and a relay drains it later. Mock the enqueue helper so tests can
// assert events were *enqueued* (the relay itself is covered by a dedicated test).
jest.mock('../src/events/outbox', () => ({
  enqueueOutbox: jest.fn().mockResolvedValue('test-event-id'),
}))

// import AFTER the mocks so the service picks up the mocked modules
import { createApp } from '../src/app'
import { prisma } from '../src/config/db'
import { userServiceClient } from '../src/clients/user-service.client'
import { restaurantServiceClient } from '../src/clients/restaurant-service.client'
import { UpstreamError } from '../src/clients/http'
import { enqueueOutbox } from '../src/events/outbox'

const app = createApp()
const mocked = prisma as unknown as {
  order: {
    create: jest.Mock
    findMany: jest.Mock
    findUnique: jest.Mock
    update: jest.Mock
  }
  outboxEvent: { create: jest.Mock }
  idempotencyKey: { findUnique: jest.Mock; create: jest.Mock }
  $queryRaw: jest.Mock
  $transaction: jest.Mock
}
const mockedUser = userServiceClient as unknown as { getUser: jest.Mock }
const mockedRestaurant = restaurantServiceClient as unknown as {
  getRestaurant: jest.Mock
  getMenuItem: jest.Mock
}
const mockedEnqueue = enqueueOutbox as jest.Mock

const sampleCustomer = {
  id: 1,
  name: 'Mizan',
  email: 'mizan@test.com',
  role: 'CUSTOMER' as const,
}

const sampleRestaurant = {
  id: 10,
  ownerId: 2,
  name: 'Burger Hut',
  isOpen: true,
}

const sampleMenuItemA = {
  id: 100,
  restaurantId: 10,
  name: 'Cheeseburger',
  priceCents: 999,
  isAvailable: true,
}

const sampleMenuItemB = {
  id: 101,
  restaurantId: 10,
  name: 'Fries',
  priceCents: 399,
  isAvailable: true,
}

const sampleOrder = {
  id: 1,
  customerId: 1,
  restaurantId: 10,
  status: 'PENDING' as const,
  totalCents: 999 * 2 + 399 * 1,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
  items: [
    {
      id: 1,
      orderId: 1,
      menuItemId: 100,
      nameSnapshot: 'Cheeseburger',
      priceCentsSnapshot: 999,
      quantity: 2,
    },
    {
      id: 2,
      orderId: 1,
      menuItemId: 101,
      nameSnapshot: 'Fries',
      priceCentsSnapshot: 399,
      quantity: 1,
    },
  ],
}

const prismaError = (code: string, msg = 'mock prisma error') =>
  new Prisma.PrismaClientKnownRequestError(msg, { code, clientVersion: '5.22.0' })

describe('GET /health', () => {
  it('200 when db query resolves', async () => {
    mocked.$queryRaw.mockResolvedValueOnce([{ '?column?': 1 }])
    const res = await request(app).get('/health')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ status: 'ok', service: 'order-service', db: 'up' })
  })

  it('503 when db query rejects', async () => {
    mocked.$queryRaw.mockRejectedValueOnce(new Error('conn refused'))
    const res = await request(app).get('/health')
    expect(res.status).toBe(503)
    expect(res.body.db).toBe('down')
  })
})

describe('POST /orders', () => {
  const validBody = {
    customerId: 1,
    restaurantId: 10,
    items: [
      { menuItemId: 100, quantity: 2 },
      { menuItemId: 101, quantity: 1 },
    ],
  }

  it('201 on valid payload — snapshots prices, computes total, persists order', async () => {
    mockedUser.getUser.mockResolvedValueOnce(sampleCustomer)
    mockedRestaurant.getRestaurant.mockResolvedValueOnce(sampleRestaurant)
    mockedRestaurant.getMenuItem
      .mockResolvedValueOnce(sampleMenuItemA)
      .mockResolvedValueOnce(sampleMenuItemB)
    // Phase 9 — single tx now writes the order directly in AWAITING_PAYMENT,
    // no follow-up order.update needed.
    mocked.order.create.mockResolvedValueOnce({ ...sampleOrder, status: 'AWAITING_PAYMENT' })

    const res = await authed(request(app).post('/orders').send(validBody))

    expect(res.status).toBe(201)
    expect(res.body.totalCents).toBe(999 * 2 + 399 * 1)
    expect(res.body.items).toHaveLength(2)
    expect(mocked.order.create).toHaveBeenCalledWith({
      data: {
        customerId: 1,
        restaurantId: 10,
        totalCents: 999 * 2 + 399 * 1,
        status: 'AWAITING_PAYMENT',
        items: {
          create: [
            {
              menuItemId: 100,
              nameSnapshot: 'Cheeseburger',
              priceCentsSnapshot: 999,
              quantity: 2,
            },
            { menuItemId: 101, nameSnapshot: 'Fries', priceCentsSnapshot: 399, quantity: 1 },
          ],
        },
      },
      include: { items: true },
    })
  })

  it('400 on invalid payload (Zod validator runs before any upstream call)', async () => {
    const res = await authed(
      request(app).post('/orders').send({ customerId: 0, restaurantId: -1, items: [] }),
    )
    expect(res.status).toBe(400)
    expect(res.body.error).toHaveProperty('customerId')
    expect(res.body.error).toHaveProperty('restaurantId')
    expect(res.body.error).toHaveProperty('items')
    expect(mockedUser.getUser).not.toHaveBeenCalled()
    expect(mocked.order.create).not.toHaveBeenCalled()
  })

  it('400 when the customer does not exist (user-service returns null)', async () => {
    mockedUser.getUser.mockResolvedValueOnce(null)
    const res = await authed(request(app).post('/orders').send(validBody))
    expect(res.status).toBe(400)
    expect(res.body.error).toMatch(/customer .* does not exist/)
    expect(mockedRestaurant.getRestaurant).not.toHaveBeenCalled()
  })

  it('400 when the user exists but is not a CUSTOMER', async () => {
    mockedUser.getUser.mockResolvedValueOnce({ ...sampleCustomer, role: 'RESTAURANT_OWNER' })
    const res = await authed(request(app).post('/orders').send(validBody))
    expect(res.status).toBe(400)
    expect(res.body.error).toMatch(/not a customer/)
  })

  it('400 when the restaurant does not exist', async () => {
    mockedUser.getUser.mockResolvedValueOnce(sampleCustomer)
    mockedRestaurant.getRestaurant.mockResolvedValueOnce(null)
    const res = await authed(request(app).post('/orders').send(validBody))
    expect(res.status).toBe(400)
    expect(res.body.error).toMatch(/restaurant .* does not exist/)
  })

  it('409 when the restaurant is closed', async () => {
    mockedUser.getUser.mockResolvedValueOnce(sampleCustomer)
    mockedRestaurant.getRestaurant.mockResolvedValueOnce({ ...sampleRestaurant, isOpen: false })
    const res = await authed(request(app).post('/orders').send(validBody))
    expect(res.status).toBe(409)
    expect(res.body.error).toMatch(/closed/)
  })

  it('400 when a menu item belongs to a different restaurant', async () => {
    mockedUser.getUser.mockResolvedValueOnce(sampleCustomer)
    mockedRestaurant.getRestaurant.mockResolvedValueOnce(sampleRestaurant)
    mockedRestaurant.getMenuItem.mockResolvedValueOnce({ ...sampleMenuItemA, restaurantId: 999 })
    const res = await authed(request(app).post('/orders').send(validBody))
    expect(res.status).toBe(400)
    expect(res.body.error).toMatch(/does not belong to restaurant/)
  })

  it('409 when a menu item is not available', async () => {
    mockedUser.getUser.mockResolvedValueOnce(sampleCustomer)
    mockedRestaurant.getRestaurant.mockResolvedValueOnce(sampleRestaurant)
    mockedRestaurant.getMenuItem.mockResolvedValueOnce({ ...sampleMenuItemA, isAvailable: false })
    const res = await authed(request(app).post('/orders').send(validBody))
    expect(res.status).toBe(409)
    expect(res.body.error).toMatch(/not available/)
  })

  it('503 when an upstream service times out', async () => {
    mockedUser.getUser.mockRejectedValueOnce(
      new UpstreamError('user-service', 'timeout', null, 'user-service timed out after 500ms'),
    )
    const res = await authed(request(app).post('/orders').send(validBody))
    expect(res.status).toBe(503)
    expect(res.body.error).toMatch(/user-service/)
    expect(mocked.order.create).not.toHaveBeenCalled()
  })

  it('ignores any client-supplied total — server computes from snapshotted prices', async () => {
    mockedUser.getUser.mockResolvedValueOnce(sampleCustomer)
    mockedRestaurant.getRestaurant.mockResolvedValueOnce(sampleRestaurant)
    mockedRestaurant.getMenuItem
      .mockResolvedValueOnce(sampleMenuItemA)
      .mockResolvedValueOnce(sampleMenuItemB)
    mocked.order.create.mockResolvedValueOnce({ ...sampleOrder, status: 'AWAITING_PAYMENT' })

    await authed(request(app).post('/orders').send({ ...validBody, totalCents: 1 }))

    const passedData = mocked.order.create.mock.calls[0][0].data
    expect(passedData.totalCents).toBe(999 * 2 + 399 * 1)
    expect(passedData).not.toHaveProperty('total')
  })

  it('Phase 9 — enqueues order.created in the outbox after the order is persisted (no direct broker publish)', async () => {
    mockedUser.getUser.mockResolvedValueOnce(sampleCustomer)
    mockedRestaurant.getRestaurant.mockResolvedValueOnce(sampleRestaurant)
    mockedRestaurant.getMenuItem
      .mockResolvedValueOnce(sampleMenuItemA)
      .mockResolvedValueOnce(sampleMenuItemB)
    mocked.order.create.mockResolvedValueOnce({ ...sampleOrder, status: 'AWAITING_PAYMENT' })

    const res = await authed(request(app).post('/orders').send(validBody))
    expect(res.status).toBe(201)
    expect(mockedEnqueue).toHaveBeenCalledTimes(1)
    expect(mockedEnqueue).toHaveBeenCalledWith(
      expect.anything(), // tx client
      {
        type: 'order.created',
        payload: {
          orderId: sampleOrder.id,
          customerId: sampleOrder.customerId,
          restaurantId: sampleOrder.restaurantId,
          totalCents: sampleOrder.totalCents,
          recipient: sampleCustomer.email,
        },
      },
      expect.any(String), // requestId stamped by correlation-id middleware
    )
  })

  it('does NOT enqueue when the order creation fails (validation rejected upstream)', async () => {
    mockedUser.getUser.mockResolvedValueOnce(null) // customer does not exist → BadRequest
    await authed(request(app).post('/orders').send(validBody))
    expect(mocked.order.create).not.toHaveBeenCalled()
    expect(mockedEnqueue).not.toHaveBeenCalled()
  })

  it('Phase 9 — order is created directly in AWAITING_PAYMENT inside the same tx as the outbox enqueue', async () => {
    mockedUser.getUser.mockResolvedValueOnce(sampleCustomer)
    mockedRestaurant.getRestaurant.mockResolvedValueOnce(sampleRestaurant)
    mockedRestaurant.getMenuItem
      .mockResolvedValueOnce(sampleMenuItemA)
      .mockResolvedValueOnce(sampleMenuItemB)
    mocked.order.create.mockResolvedValueOnce({ ...sampleOrder, status: 'AWAITING_PAYMENT' })

    const res = await authed(request(app).post('/orders').send(validBody))

    expect(res.status).toBe(201)
    expect(res.body.status).toBe('AWAITING_PAYMENT')
    // single create — no follow-up order.update
    expect(mocked.order.update).not.toHaveBeenCalled()
    // status passed to create directly (the saga §6 requires AWAITING_PAYMENT before publish)
    expect(mocked.order.create.mock.calls[0][0].data.status).toBe('AWAITING_PAYMENT')
    // outbox was enqueued in the same tx
    expect(mocked.$transaction).toHaveBeenCalledTimes(1)
    expect(mockedEnqueue).toHaveBeenCalledTimes(1)
  })
})

describe('GET /orders', () => {
  it('returns list (admin: no scoping)', async () => {
    mocked.order.findMany.mockResolvedValueOnce([sampleOrder])
    const res = await authed(request(app).get('/orders'), 1, 'ADMIN')
    expect(res.status).toBe(200)
    expect(res.body).toHaveLength(1)
    expect(mocked.order.findMany).toHaveBeenCalledWith({
      where: { customerId: undefined, restaurantId: undefined, status: undefined },
      orderBy: { createdAt: 'desc' },
      include: { items: true },
    })
  })

  it('filters by customerId, restaurantId, status (admin)', async () => {
    mocked.order.findMany.mockResolvedValueOnce([sampleOrder])
    const res = await authed(
      request(app)
        .get('/orders')
        .query({ customerId: '1', restaurantId: '10', status: 'PENDING' }),
      1,
      'ADMIN',
    )
    expect(res.status).toBe(200)
    expect(mocked.order.findMany).toHaveBeenCalledWith({
      where: { customerId: 1, restaurantId: 10, status: 'PENDING' },
      orderBy: { createdAt: 'desc' },
      include: { items: true },
    })
  })

  it('400 on garbage filter value', async () => {
    const res = await authed(
      request(app).get('/orders').query({ customerId: 'abc' }),
      1,
      'ADMIN',
    )
    expect(res.status).toBe(400)
    expect(mocked.order.findMany).not.toHaveBeenCalled()
  })

  it('400 on unknown status filter', async () => {
    const res = await authed(
      request(app).get('/orders').query({ status: 'FROZEN' }),
      1,
      'ADMIN',
    )
    expect(res.status).toBe(400)
    expect(mocked.order.findMany).not.toHaveBeenCalled()
  })
})

describe('GET /orders/:id', () => {
  it('200 when found (self read by the order owner)', async () => {
    mocked.order.findUnique.mockResolvedValueOnce(sampleOrder)
    // sampleOrder.customerId === 1, so a CUSTOMER caller with id=1 passes the ownership check
    const res = await authed(request(app).get('/orders/1'))
    expect(res.status).toBe(200)
    expect(res.body.id).toBe(1)
    expect(mocked.order.findUnique).toHaveBeenCalledWith({
      where: { id: 1 },
      include: { items: true },
    })
  })

  it('400 on non-numeric id (parseId guard)', async () => {
    const res = await authed(request(app).get('/orders/abc'))
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('id must be a positive integer')
    expect(mocked.order.findUnique).not.toHaveBeenCalled()
  })

  it('404 when service throws NotFound', async () => {
    mocked.order.findUnique.mockResolvedValueOnce(null)
    // use ADMIN so the ownership branch doesn't get tried before the 404 surfaces
    const res = await authed(request(app).get('/orders/9999'), 1, 'ADMIN')
    expect(res.status).toBe(404)
    expect(res.body.error).toBe('order not found')
  })
})

describe('PATCH /orders/:id/status', () => {
  it('200 on a legal transition (PENDING -> AWAITING_PAYMENT) — admin', async () => {
    // controller loads order for authz, then service re-loads for the state-machine check
    mocked.order.findUnique
      .mockResolvedValueOnce({ ...sampleOrder, status: 'PENDING' })
      .mockResolvedValueOnce({ ...sampleOrder, status: 'PENDING' })
    mocked.order.update.mockResolvedValueOnce({ ...sampleOrder, status: 'AWAITING_PAYMENT' })
    // only admin can drive AWAITING_PAYMENT; customers can only cancel
    const res = await authed(
      request(app).patch('/orders/1/status').send({ status: 'AWAITING_PAYMENT' }),
      1,
      'ADMIN',
    )
    expect(res.status).toBe(200)
    expect(res.body.status).toBe('AWAITING_PAYMENT')
    expect(mocked.order.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { status: 'AWAITING_PAYMENT' },
      include: { items: true },
    })
  })

  it('409 on an illegal transition (PENDING -> DELIVERED) — admin bypasses authz, state machine still rejects', async () => {
    mocked.order.findUnique
      .mockResolvedValueOnce({ ...sampleOrder, status: 'PENDING' })
      .mockResolvedValueOnce({ ...sampleOrder, status: 'PENDING' })
    const res = await authed(
      request(app).patch('/orders/1/status').send({ status: 'DELIVERED' }),
      1,
      'ADMIN',
    )
    expect(res.status).toBe(409)
    expect(res.body.error).toMatch(/cannot transition/)
    expect(mocked.order.update).not.toHaveBeenCalled()
  })

  it('400 on unknown status', async () => {
    const res = await authed(
      request(app).patch('/orders/1/status').send({ status: 'NOPE' }),
      1,
      'ADMIN',
    )
    expect(res.status).toBe(400)
    expect(res.body.error).toHaveProperty('status')
    expect(mocked.order.findUnique).not.toHaveBeenCalled()
  })

  it('404 when the order does not exist', async () => {
    mocked.order.findUnique.mockResolvedValueOnce(null)
    const res = await authed(
      request(app).patch('/orders/9999/status').send({ status: 'CANCELLED' }),
      1,
      'ADMIN',
    )
    expect(res.status).toBe(404)
  })

  it('is idempotent — setting the same status returns 200 without an update', async () => {
    // 1) controller authz load, 2) service.updateStatus's "current" lookup, 3) the no-op return load
    mocked.order.findUnique
      .mockResolvedValueOnce({ ...sampleOrder, status: 'PENDING' })
      .mockResolvedValueOnce({ ...sampleOrder, status: 'PENDING' })
      .mockResolvedValueOnce(sampleOrder)
    const res = await authed(
      request(app).patch('/orders/1/status').send({ status: 'PENDING' }),
      1,
      'ADMIN',
    )
    expect(res.status).toBe(200)
    expect(mocked.order.update).not.toHaveBeenCalled()
  })

  it('404 when prisma raises P2025 mid-update (race with delete)', async () => {
    mocked.order.findUnique
      .mockResolvedValueOnce({ ...sampleOrder, status: 'PENDING' })
      .mockResolvedValueOnce({ ...sampleOrder, status: 'PENDING' })
    mocked.order.update.mockRejectedValueOnce(prismaError('P2025'))
    const res = await authed(
      request(app).patch('/orders/1/status').send({ status: 'CANCELLED' }),
      1,
      'ADMIN',
    )
    expect(res.status).toBe(404)
  })
})

describe('x-request-id (correlation middleware)', () => {
  it('echoes a caller-supplied id', async () => {
    mocked.$queryRaw.mockResolvedValueOnce([{ '?column?': 1 }])
    const res = await request(app).get('/health').set('x-request-id', 'my-trace-123')
    expect(res.headers['x-request-id']).toBe('my-trace-123')
  })

  it('generates a UUID when missing', async () => {
    mocked.$queryRaw.mockResolvedValueOnce([{ '?column?': 1 }])
    const res = await request(app).get('/health')
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('forwards the correlation id to upstream clients', async () => {
    mockedUser.getUser.mockResolvedValueOnce(sampleCustomer)
    mockedRestaurant.getRestaurant.mockResolvedValueOnce(sampleRestaurant)
    mockedRestaurant.getMenuItem.mockResolvedValueOnce(sampleMenuItemA)
    mocked.order.create.mockResolvedValueOnce({ ...sampleOrder, status: 'AWAITING_PAYMENT' })

    await authed(
      request(app)
        .post('/orders')
        .set('x-request-id', 'trace-xyz')
        .send({
          customerId: 1,
          restaurantId: 10,
          items: [{ menuItemId: 100, quantity: 1 }],
        }),
    )

    expect(mockedUser.getUser).toHaveBeenCalledWith(1, 'trace-xyz')
    expect(mockedRestaurant.getRestaurant).toHaveBeenCalledWith(10, 'trace-xyz')
    expect(mockedRestaurant.getMenuItem).toHaveBeenCalledWith(100, 'trace-xyz')
  })
})
