// Phase 8 — authorization tests. The controllers enforce:
//   POST   /orders            : CUSTOMER (or ADMIN). Non-admin: customerId is forced to caller id;
//                               body customerId is ignored. ADMIN must pass an explicit customerId.
//   GET    /orders            : ADMIN sees all; CUSTOMER sees own (customerId forced to caller id);
//                               RESTAURANT_OWNER must pass restaurantId AND own that restaurant.
//   GET    /orders/:id        : ADMIN, or the order's customer, or the owner of the order's
//                               restaurant. Anyone else → 403.
//   PATCH  /orders/:id/status : customer can only CANCEL their own order; owner can advance to
//                               PREPARING + READY_FOR_PICKUP on their restaurant's orders (Block D
//                               narrowed this — driver app now owns OUT_FOR_DELIVERY + DELIVERED);
//                               ADMIN any legal transition.

import request from 'supertest'
import type { Test as SupertestTest } from 'supertest'

jest.mock('../src/config/db', () => {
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

jest.mock('../src/events/outbox', () => ({
  enqueueOutbox: jest.fn().mockResolvedValue('test-event-id'),
}))

import { createApp } from '../src/app'
import { prisma } from '../src/config/db'
import { userServiceClient } from '../src/clients/user-service.client'
import { restaurantServiceClient } from '../src/clients/restaurant-service.client'

const app = createApp()
const mocked = prisma as unknown as {
  order: {
    create: jest.Mock
    findMany: jest.Mock
    findUnique: jest.Mock
    update: jest.Mock
  }
}
const mockedUser = userServiceClient as unknown as { getUser: jest.Mock }
const mockedRestaurant = restaurantServiceClient as unknown as {
  getRestaurant: jest.Mock
  getMenuItem: jest.Mock
}

type Role = 'CUSTOMER' | 'RESTAURANT_OWNER' | 'DELIVERY_AGENT' | 'ADMIN'
const authed = (req: SupertestTest, id: number, role: Role) =>
  req.set('x-user-id', String(id)).set('x-user-role', role)

const CUSTOMER_ID = 1
const OWNER_ID = 2
const RESTAURANT_ID = 10
const OTHER_CUSTOMER_ID = 7

const sampleCustomer = {
  id: CUSTOMER_ID,
  name: 'Alice',
  email: 'alice@test.com',
  role: 'CUSTOMER' as const,
}
const sampleRestaurant = {
  id: RESTAURANT_ID,
  ownerId: OWNER_ID,
  name: 'Test Cafe',
  isOpen: true,
}
const sampleMenuItem = {
  id: 100,
  restaurantId: RESTAURANT_ID,
  name: 'Burger',
  priceCents: 999,
  isAvailable: true,
}

// an order that already lives in the database — used by GET/PATCH tests
const persistedOrder = {
  id: 50,
  customerId: CUSTOMER_ID,
  restaurantId: RESTAURANT_ID,
  status: 'PENDING' as const,
  totalCents: 999,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
  items: [],
}

const validCreateBody = {
  customerId: CUSTOMER_ID,
  restaurantId: RESTAURANT_ID,
  items: [{ menuItemId: 100, quantity: 1 }],
}

describe('authn — missing gateway headers', () => {
  it.each([
    ['post', '/orders', validCreateBody as object | null],
    ['get', '/orders', null],
    ['get', '/orders/50', null],
    ['patch', '/orders/50/status', { status: 'CANCELLED' }],
  ] as const)('%s %s → 401 without headers', async (verb, path, body) => {
    const r = (request(app) as unknown as Record<string, (p: string) => SupertestTest>)[verb](path)
    const res = await (body ? r.send(body) : r)
    expect(res.status).toBe(401)
    expect(res.body.error).toMatch(/missing caller/)
  })
})

describe('POST /orders — role enforcement + customerId anti-spoofing', () => {
  it('RESTAURANT_OWNER → 403 (only customers and admins can place orders)', async () => {
    const res = await authed(request(app).post('/orders').send(validCreateBody), OWNER_ID, 'RESTAURANT_OWNER')
    expect(res.status).toBe(403)
    expect(mockedUser.getUser).not.toHaveBeenCalled()
  })

  it('DELIVERY_AGENT → 403', async () => {
    const res = await authed(request(app).post('/orders').send(validCreateBody), 99, 'DELIVERY_AGENT')
    expect(res.status).toBe(403)
  })

  it('CUSTOMER places an order — controller forces customerId to caller id, body customerId is ignored', async () => {
    mockedUser.getUser.mockResolvedValueOnce({ ...sampleCustomer, id: CUSTOMER_ID })
    mockedRestaurant.getRestaurant.mockResolvedValueOnce(sampleRestaurant)
    mockedRestaurant.getMenuItem.mockResolvedValueOnce(sampleMenuItem)
    mocked.order.create.mockResolvedValueOnce({ ...persistedOrder, status: 'AWAITING_PAYMENT' })

    // caller id=1; body lies with customerId=999 — service must persist 1
    await authed(
      request(app).post('/orders').send({ ...validCreateBody, customerId: 999 }),
      CUSTOMER_ID,
      'CUSTOMER',
    )

    expect(mocked.order.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ customerId: CUSTOMER_ID }),
      }),
    )
  })

  it('ADMIN must pass an explicit, valid customerId (no implicit self-ordering for admins)', async () => {
    const res = await authed(
      // body customerId missing → 400 from the validator OR from the controller's check
      request(app)
        .post('/orders')
        .send({ restaurantId: RESTAURANT_ID, items: [{ menuItemId: 100, quantity: 1 }] }),
      99,
      'ADMIN',
    )
    expect(res.status).toBe(400)
  })
})

describe('GET /orders — scope by role', () => {
  it('CUSTOMER: query customerId is ignored — service is scoped to the caller id', async () => {
    mocked.order.findMany.mockResolvedValueOnce([])
    // caller is customer 1; query lies with customerId=999 — service must filter by 1
    await authed(
      request(app).get('/orders').query({ customerId: '999' }),
      CUSTOMER_ID,
      'CUSTOMER',
    )
    expect(mocked.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ customerId: CUSTOMER_ID }),
      }),
    )
  })

  it('RESTAURANT_OWNER: must pass restaurantId → 400 otherwise', async () => {
    const res = await authed(request(app).get('/orders'), OWNER_ID, 'RESTAURANT_OWNER')
    expect(res.status).toBe(400)
    expect(res.body.error).toMatch(/restaurantId is required/)
    expect(mocked.order.findMany).not.toHaveBeenCalled()
  })

  it('RESTAURANT_OWNER: passing a restaurant they do not own → 403', async () => {
    mockedRestaurant.getRestaurant.mockResolvedValueOnce({ ...sampleRestaurant, ownerId: 999 })
    const res = await authed(
      request(app).get('/orders').query({ restaurantId: String(RESTAURANT_ID) }),
      OWNER_ID,
      'RESTAURANT_OWNER',
    )
    expect(res.status).toBe(403)
    expect(mocked.order.findMany).not.toHaveBeenCalled()
  })

  it('RESTAURANT_OWNER: their own restaurant → 200', async () => {
    mockedRestaurant.getRestaurant.mockResolvedValueOnce(sampleRestaurant)
    mocked.order.findMany.mockResolvedValueOnce([])
    const res = await authed(
      request(app).get('/orders').query({ restaurantId: String(RESTAURANT_ID) }),
      OWNER_ID,
      'RESTAURANT_OWNER',
    )
    expect(res.status).toBe(200)
  })
})

describe('GET /orders/:id — ownership', () => {
  it('order customer (self) → 200', async () => {
    mocked.order.findUnique.mockResolvedValueOnce(persistedOrder)
    const res = await authed(request(app).get('/orders/50'), CUSTOMER_ID, 'CUSTOMER')
    expect(res.status).toBe(200)
    // no restaurant lookup needed — the self-customer branch returned early
    expect(mockedRestaurant.getRestaurant).not.toHaveBeenCalled()
  })

  it('different customer → 403 (cannot read another customer\'s order)', async () => {
    mocked.order.findUnique.mockResolvedValueOnce(persistedOrder)
    // controller falls through the self-check and tries the restaurant-owner check
    mockedRestaurant.getRestaurant.mockResolvedValueOnce(sampleRestaurant)
    const res = await authed(request(app).get('/orders/50'), OTHER_CUSTOMER_ID, 'CUSTOMER')
    expect(res.status).toBe(403)
  })

  it('restaurant owner of the order\'s restaurant → 200', async () => {
    mocked.order.findUnique.mockResolvedValueOnce(persistedOrder)
    mockedRestaurant.getRestaurant.mockResolvedValueOnce(sampleRestaurant)
    const res = await authed(request(app).get('/orders/50'), OWNER_ID, 'RESTAURANT_OWNER')
    expect(res.status).toBe(200)
  })

  it('a different restaurant\'s owner → 403', async () => {
    mocked.order.findUnique.mockResolvedValueOnce(persistedOrder)
    mockedRestaurant.getRestaurant.mockResolvedValueOnce({ ...sampleRestaurant, ownerId: 999 })
    const res = await authed(request(app).get('/orders/50'), OWNER_ID, 'RESTAURANT_OWNER')
    expect(res.status).toBe(403)
  })

  it('ADMIN → 200 for any order', async () => {
    mocked.order.findUnique.mockResolvedValueOnce(persistedOrder)
    const res = await authed(request(app).get('/orders/50'), 999, 'ADMIN')
    expect(res.status).toBe(200)
  })
})

describe('PATCH /orders/:id/status — per-role transition rules', () => {
  it('customer can CANCEL their own order', async () => {
    // controller authz load, then service.updateStatus's own load
    mocked.order.findUnique
      .mockResolvedValueOnce(persistedOrder)
      .mockResolvedValueOnce(persistedOrder)
    mocked.order.update.mockResolvedValueOnce({ ...persistedOrder, status: 'CANCELLED' })
    const res = await authed(
      request(app).patch('/orders/50/status').send({ status: 'CANCELLED' }),
      CUSTOMER_ID,
      'CUSTOMER',
    )
    expect(res.status).toBe(200)
  })

  it('customer cannot CANCEL someone else\'s order → 403', async () => {
    mocked.order.findUnique.mockResolvedValueOnce(persistedOrder)
    const res = await authed(
      request(app).patch('/orders/50/status').send({ status: 'CANCELLED' }),
      OTHER_CUSTOMER_ID,
      'CUSTOMER',
    )
    expect(res.status).toBe(403)
    expect(mocked.order.update).not.toHaveBeenCalled()
  })

  it('customer cannot drive non-cancel transitions on their own order → 403', async () => {
    mocked.order.findUnique.mockResolvedValueOnce(persistedOrder)
    const res = await authed(
      request(app).patch('/orders/50/status').send({ status: 'PREPARING' }),
      CUSTOMER_ID,
      'CUSTOMER',
    )
    expect(res.status).toBe(403)
    expect(res.body.error).toMatch(/cancel/)
  })

  it('restaurant owner can advance to PREPARING on their restaurant\'s order', async () => {
    mocked.order.findUnique
      .mockResolvedValueOnce(persistedOrder)
      .mockResolvedValueOnce({ ...persistedOrder, status: 'CONFIRMED' })
    mockedRestaurant.getRestaurant.mockResolvedValueOnce(sampleRestaurant)
    mocked.order.update.mockResolvedValueOnce({ ...persistedOrder, status: 'PREPARING' })
    const res = await authed(
      request(app).patch('/orders/50/status').send({ status: 'PREPARING' }),
      OWNER_ID,
      'RESTAURANT_OWNER',
    )
    expect(res.status).toBe(200)
  })

  it('restaurant owner cannot drive AWAITING_PAYMENT (only PREPARING/READY_FOR_PICKUP) → 403', async () => {
    mocked.order.findUnique.mockResolvedValueOnce(persistedOrder)
    mockedRestaurant.getRestaurant.mockResolvedValueOnce(sampleRestaurant)
    const res = await authed(
      request(app).patch('/orders/50/status').send({ status: 'AWAITING_PAYMENT' }),
      OWNER_ID,
      'RESTAURANT_OWNER',
    )
    expect(res.status).toBe(403)
    expect(mocked.order.update).not.toHaveBeenCalled()
  })

  // Block D — owner no longer reaches the delivery states; the driver app does.
  it('restaurant owner cannot drive OUT_FOR_DELIVERY (driver-only territory) → 403', async () => {
    mocked.order.findUnique.mockResolvedValueOnce(persistedOrder)
    mockedRestaurant.getRestaurant.mockResolvedValueOnce(sampleRestaurant)
    const res = await authed(
      request(app).patch('/orders/50/status').send({ status: 'OUT_FOR_DELIVERY' }),
      OWNER_ID,
      'RESTAURANT_OWNER',
    )
    expect(res.status).toBe(403)
    expect(mocked.order.update).not.toHaveBeenCalled()
  })

  it('restaurant owner cannot drive DELIVERED (driver-only territory) → 403', async () => {
    mocked.order.findUnique.mockResolvedValueOnce(persistedOrder)
    mockedRestaurant.getRestaurant.mockResolvedValueOnce(sampleRestaurant)
    const res = await authed(
      request(app).patch('/orders/50/status').send({ status: 'DELIVERED' }),
      OWNER_ID,
      'RESTAURANT_OWNER',
    )
    expect(res.status).toBe(403)
    expect(mocked.order.update).not.toHaveBeenCalled()
  })

  it('restaurant owner can advance to READY_FOR_PICKUP on their restaurant\'s order', async () => {
    mocked.order.findUnique
      .mockResolvedValueOnce({ ...persistedOrder, status: 'PREPARING' })
      .mockResolvedValueOnce({ ...persistedOrder, status: 'PREPARING' })
    mockedRestaurant.getRestaurant.mockResolvedValueOnce(sampleRestaurant)
    mocked.order.update.mockResolvedValueOnce({ ...persistedOrder, status: 'READY_FOR_PICKUP' })
    const res = await authed(
      request(app).patch('/orders/50/status').send({ status: 'READY_FOR_PICKUP' }),
      OWNER_ID,
      'RESTAURANT_OWNER',
    )
    expect(res.status).toBe(200)
  })

  it('restaurant owner of a different restaurant → 403', async () => {
    mocked.order.findUnique.mockResolvedValueOnce(persistedOrder)
    mockedRestaurant.getRestaurant.mockResolvedValueOnce({ ...sampleRestaurant, ownerId: 999 })
    const res = await authed(
      request(app).patch('/orders/50/status').send({ status: 'PREPARING' }),
      OWNER_ID,
      'RESTAURANT_OWNER',
    )
    expect(res.status).toBe(403)
  })

  it('DELIVERY_AGENT → 403 (no transition rights yet)', async () => {
    mocked.order.findUnique.mockResolvedValueOnce(persistedOrder)
    const res = await authed(
      request(app).patch('/orders/50/status').send({ status: 'DELIVERED' }),
      99,
      'DELIVERY_AGENT',
    )
    expect(res.status).toBe(403)
  })
})

// Block H — kitchen-display sugar endpoints. Same authz semantics as the generic
// PATCH /:id/status above; these tests exercise the new dedicated routes
// (POST /:id/ack, POST /:id/ready) end-to-end through the controller helper.
describe('POST /orders/:id/ack (block H)', () => {
  it('owner of the order\'s restaurant: 200 + transitions to PREPARING', async () => {
    mocked.order.findUnique
      .mockResolvedValueOnce({ ...persistedOrder, status: 'CONFIRMED' })
      .mockResolvedValueOnce({ ...persistedOrder, status: 'CONFIRMED' })
    mockedRestaurant.getRestaurant.mockResolvedValueOnce(sampleRestaurant)
    mocked.order.update.mockResolvedValueOnce({ ...persistedOrder, status: 'PREPARING' })
    const res = await authed(
      request(app).post('/orders/50/ack'),
      OWNER_ID,
      'RESTAURANT_OWNER',
    )
    expect(res.status).toBe(200)
    expect(mocked.order.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'PREPARING' } }),
    )
  })

  it('admin: 200 (ownership check is skipped for ADMIN)', async () => {
    mocked.order.findUnique
      .mockResolvedValueOnce({ ...persistedOrder, status: 'CONFIRMED' })
      .mockResolvedValueOnce({ ...persistedOrder, status: 'CONFIRMED' })
    mocked.order.update.mockResolvedValueOnce({ ...persistedOrder, status: 'PREPARING' })
    const res = await authed(request(app).post('/orders/50/ack'), 1, 'ADMIN')
    expect(res.status).toBe(200)
  })

  it('different restaurant\'s owner: 403', async () => {
    mocked.order.findUnique.mockResolvedValueOnce(persistedOrder)
    mockedRestaurant.getRestaurant.mockResolvedValueOnce({ ...sampleRestaurant, ownerId: 999 })
    const res = await authed(
      request(app).post('/orders/50/ack'),
      OWNER_ID,
      'RESTAURANT_OWNER',
    )
    expect(res.status).toBe(403)
    expect(mocked.order.update).not.toHaveBeenCalled()
  })

  it('CUSTOMER role: 403', async () => {
    const res = await authed(request(app).post('/orders/50/ack'), CUSTOMER_ID, 'CUSTOMER')
    expect(res.status).toBe(403)
    expect(mocked.order.update).not.toHaveBeenCalled()
  })

  it('state machine still rejects illegal source state (e.g. ack on PENDING)', async () => {
    mocked.order.findUnique
      .mockResolvedValueOnce({ ...persistedOrder, status: 'PENDING' })
      .mockResolvedValueOnce({ ...persistedOrder, status: 'PENDING' })
    mockedRestaurant.getRestaurant.mockResolvedValueOnce(sampleRestaurant)
    const res = await authed(
      request(app).post('/orders/50/ack'),
      OWNER_ID,
      'RESTAURANT_OWNER',
    )
    expect(res.status).toBe(409)
    expect(mocked.order.update).not.toHaveBeenCalled()
  })
})

describe('POST /orders/:id/ready (block H)', () => {
  it('owner of the order\'s restaurant: 200 + transitions to READY_FOR_PICKUP', async () => {
    mocked.order.findUnique
      .mockResolvedValueOnce({ ...persistedOrder, status: 'PREPARING' })
      .mockResolvedValueOnce({ ...persistedOrder, status: 'PREPARING' })
    mockedRestaurant.getRestaurant.mockResolvedValueOnce(sampleRestaurant)
    mocked.order.update.mockResolvedValueOnce({ ...persistedOrder, status: 'READY_FOR_PICKUP' })
    const res = await authed(
      request(app).post('/orders/50/ready'),
      OWNER_ID,
      'RESTAURANT_OWNER',
    )
    expect(res.status).toBe(200)
    expect(mocked.order.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'READY_FOR_PICKUP' } }),
    )
  })

  it('rejects /ready when the order is still CONFIRMED (must go via /ack first)', async () => {
    mocked.order.findUnique
      .mockResolvedValueOnce({ ...persistedOrder, status: 'CONFIRMED' })
      .mockResolvedValueOnce({ ...persistedOrder, status: 'CONFIRMED' })
    mockedRestaurant.getRestaurant.mockResolvedValueOnce(sampleRestaurant)
    const res = await authed(
      request(app).post('/orders/50/ready'),
      OWNER_ID,
      'RESTAURANT_OWNER',
    )
    expect(res.status).toBe(409)
  })
})
