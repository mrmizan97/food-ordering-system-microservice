// Phase 9 — request-level idempotency on POST /orders.
//
// We mock everything: prisma (idempotencyKey table + a complete enough surface
// for the order-creation path), the upstream clients, and the outbox enqueue.
// Then we drive the controller and verify the cache hit replays the stored
// response without doing the order-creation work twice.

import request from 'supertest'
import type { Test as SupertestTest } from 'supertest'

type Role = 'CUSTOMER' | 'RESTAURANT_OWNER' | 'DELIVERY_AGENT' | 'ADMIN'
const authed = (req: SupertestTest, id = 1, role: Role = 'CUSTOMER') =>
  req.set('x-user-id', String(id)).set('x-user-role', role)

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
  order: { create: jest.Mock; findUnique: jest.Mock; update: jest.Mock }
  idempotencyKey: { findUnique: jest.Mock; create: jest.Mock }
}
const mockedUser = userServiceClient as unknown as { getUser: jest.Mock }
const mockedRestaurant = restaurantServiceClient as unknown as {
  getRestaurant: jest.Mock
  getMenuItem: jest.Mock
}

const validBody = {
  customerId: 1,
  restaurantId: 10,
  items: [{ menuItemId: 100, quantity: 1 }],
}

const sampleCustomer = { id: 1, name: 'Mizan', email: 'm@x.com', role: 'CUSTOMER' as const }
const sampleRestaurant = { id: 10, ownerId: 2, name: 'X', isOpen: true }
const sampleMenuItem = { id: 100, restaurantId: 10, name: 'Burger', priceCents: 999, isAvailable: true }
const sampleOrder = {
  id: 1,
  customerId: 1,
  restaurantId: 10,
  status: 'AWAITING_PAYMENT' as const,
  totalCents: 999,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  items: [{ id: 1, orderId: 1, menuItemId: 100, nameSnapshot: 'Burger', priceCentsSnapshot: 999, quantity: 1 }],
}

beforeEach(() => {
  mocked.order.create.mockReset()
  mocked.order.findUnique.mockReset()
  mocked.order.update.mockReset()
  mocked.idempotencyKey.findUnique.mockReset()
  mocked.idempotencyKey.create.mockReset()
  mockedUser.getUser.mockReset()
  mockedRestaurant.getRestaurant.mockReset()
  mockedRestaurant.getMenuItem.mockReset()
})

describe('POST /orders — Idempotency-Key', () => {
  it('no header → behaves as before (no cache lookup, no cache write)', async () => {
    mockedUser.getUser.mockResolvedValueOnce(sampleCustomer)
    mockedRestaurant.getRestaurant.mockResolvedValueOnce(sampleRestaurant)
    mockedRestaurant.getMenuItem.mockResolvedValueOnce(sampleMenuItem)
    mocked.order.create.mockResolvedValueOnce(sampleOrder)

    const res = await authed(request(app).post('/orders').send(validBody))

    expect(res.status).toBe(201)
    expect(mocked.idempotencyKey.findUnique).not.toHaveBeenCalled()
    expect(mocked.idempotencyKey.create).not.toHaveBeenCalled()
  })

  it('cache miss → runs the controller, caches the (200/201, body) for the (key, caller, method, path)', async () => {
    mocked.idempotencyKey.findUnique.mockResolvedValueOnce(null)
    mocked.idempotencyKey.create.mockResolvedValueOnce({})
    mockedUser.getUser.mockResolvedValueOnce(sampleCustomer)
    mockedRestaurant.getRestaurant.mockResolvedValueOnce(sampleRestaurant)
    mockedRestaurant.getMenuItem.mockResolvedValueOnce(sampleMenuItem)
    mocked.order.create.mockResolvedValueOnce(sampleOrder)

    const res = await authed(
      request(app).post('/orders').set('Idempotency-Key', 'abc12345').send(validBody),
    )

    expect(res.status).toBe(201)
    // cache write is fire-and-forget; let it land
    await new Promise((r) => setImmediate(r))
    expect(mocked.idempotencyKey.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          key: 'abc12345',
          method: 'POST',
          path: '/orders',
          callerId: 1,
          statusCode: 201,
        }),
      }),
    )
  })

  it('cache hit → replays the stored response, skips the controller entirely', async () => {
    mocked.idempotencyKey.findUnique.mockResolvedValueOnce({
      key: 'abc12345',
      method: 'POST',
      path: '/orders',
      callerId: 1,
      statusCode: 201,
      responseBody: { id: 1, status: 'AWAITING_PAYMENT', replayed: true },
      createdAt: new Date(),
    })

    const res = await authed(
      request(app).post('/orders').set('Idempotency-Key', 'abc12345').send(validBody),
    )

    expect(res.status).toBe(201)
    expect(res.body).toEqual({ id: 1, status: 'AWAITING_PAYMENT', replayed: true })
    // controller never ran
    expect(mockedUser.getUser).not.toHaveBeenCalled()
    expect(mocked.order.create).not.toHaveBeenCalled()
  })

  it('cache hit by different caller → 422 (replay scoped per-caller)', async () => {
    mocked.idempotencyKey.findUnique.mockResolvedValueOnce({
      key: 'abc12345',
      method: 'POST',
      path: '/orders',
      callerId: 999, // someone else used this key
      statusCode: 201,
      responseBody: {},
      createdAt: new Date(),
    })

    const res = await authed(
      request(app).post('/orders').set('Idempotency-Key', 'abc12345').send(validBody),
    )

    expect(res.status).toBe(422)
    expect(res.body.error).toMatch(/reused/)
    expect(mocked.order.create).not.toHaveBeenCalled()
  })

  it('400 on malformed key (too short / bad chars)', async () => {
    const res = await authed(
      request(app).post('/orders').set('Idempotency-Key', 'bad!').send(validBody),
    )
    expect(res.status).toBe(400)
    expect(mocked.idempotencyKey.findUnique).not.toHaveBeenCalled()
  })
})
