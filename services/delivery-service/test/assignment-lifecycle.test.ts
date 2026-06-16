// Accept / decline / picked_up / delivered + the decline cascade. Prisma + the
// restaurant client + the outbox helper are all mocked; the $transaction
// passthrough means asserting any of the inner DB calls verifies the chain ran.

import request from 'supertest'
import type { Test as SupertestTest } from 'supertest'

type Role = 'CUSTOMER' | 'RESTAURANT_OWNER' | 'DELIVERY_AGENT' | 'ADMIN'
const authed = (req: SupertestTest, id = 99, role: Role = 'DELIVERY_AGENT') =>
  req.set('x-user-id', String(id)).set('x-user-role', role)

jest.mock('../src/config/db', () => {
  const prisma: Record<string, unknown> = {
    assignment: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
    },
    driver: { findMany: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    outboxEvent: { create: jest.fn() },
    processedEvent: { create: jest.fn() },
    $queryRaw: jest.fn(),
    $disconnect: jest.fn(),
  }
  prisma.$transaction = jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma))
  return { prisma }
})

jest.mock('../src/clients/restaurant-service.client', () => ({
  restaurantServiceClient: { getRestaurant: jest.fn() },
}))

jest.mock('../src/events/outbox', () => ({
  enqueueOutbox: jest.fn().mockResolvedValue('test-event-id'),
}))

import { createApp } from '../src/app'
import { prisma } from '../src/config/db'
import { restaurantServiceClient } from '../src/clients/restaurant-service.client'
import { enqueueOutbox } from '../src/events/outbox'

const app = createApp()
const mocked = prisma as unknown as {
  assignment: {
    findFirst: jest.Mock
    findUnique: jest.Mock
    findMany: jest.Mock
    create: jest.Mock
    update: jest.Mock
    count: jest.Mock
  }
  driver: { findMany: jest.Mock; findUnique: jest.Mock; update: jest.Mock }
}
const mockedRestaurant = restaurantServiceClient as unknown as { getRestaurant: jest.Mock }
const mockedEnqueue = enqueueOutbox as jest.Mock

const offered = (overrides: Record<string, unknown> = {}) => ({
  id: 500,
  orderId: 42,
  driverId: 1,
  driver: { id: 1, userId: 99, status: 'ASSIGNED' },
  restaurantId: 99,
  restaurantLat: 23.78,
  restaurantLng: 90.41,
  state: 'OFFERED',
  offeredAt: new Date('2026-06-16T00:00:00Z'),
  respondedAt: null,
  pickedUpAt: null,
  deliveredAt: null,
  ...overrides,
})

afterEach(() => {
  jest.clearAllMocks()
})

describe('GET /assignments/:id', () => {
  it('200 returns the assignment when the caller owns it', async () => {
    mocked.assignment.findUnique.mockResolvedValueOnce(offered())
    const res = await authed(request(app).get('/assignments/500'))
    expect(res.status).toBe(200)
    expect(res.body.state).toBe('OFFERED')
  })

  it('403 when the assignment belongs to another driver', async () => {
    mocked.assignment.findUnique.mockResolvedValueOnce(
      offered({ driver: { id: 1, userId: 999 } }),
    )
    const res = await authed(request(app).get('/assignments/500'))
    expect(res.status).toBe(403)
  })

  it('404 if it does not exist', async () => {
    mocked.assignment.findUnique.mockResolvedValueOnce(null)
    const res = await authed(request(app).get('/assignments/999'))
    expect(res.status).toBe(404)
  })

  it('403 when the caller is not a DELIVERY_AGENT', async () => {
    const res = await authed(request(app).get('/assignments/500'), 7, 'CUSTOMER')
    expect(res.status).toBe(403)
  })
})

describe('POST /assignments/:id/accept', () => {
  it('200 flips OFFERED→ACCEPTED + driver→PICKING_UP', async () => {
    mocked.assignment.findUnique
      .mockResolvedValueOnce(offered()) // inside tx
      .mockResolvedValueOnce(offered({ state: 'ACCEPTED' })) // final read
    mocked.assignment.update.mockResolvedValueOnce({})
    mocked.driver.update.mockResolvedValueOnce({})
    const res = await authed(request(app).post('/assignments/500/accept'))
    expect(res.status).toBe(200)
    expect(mocked.assignment.update).toHaveBeenCalledWith({
      where: { id: 500 },
      data: { state: 'ACCEPTED', respondedAt: expect.any(Date) },
    })
    expect(mocked.driver.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { status: 'PICKING_UP' },
    })
  })

  it('409 if the assignment is no longer OFFERED', async () => {
    mocked.assignment.findUnique.mockResolvedValueOnce(offered({ state: 'DECLINED' }))
    const res = await authed(request(app).post('/assignments/500/accept'))
    expect(res.status).toBe(409)
    expect(mocked.assignment.update).not.toHaveBeenCalled()
  })

  it('403 if the assignment is not the caller\'s', async () => {
    mocked.assignment.findUnique.mockResolvedValueOnce(
      offered({ driver: { id: 1, userId: 999 } }),
    )
    const res = await authed(request(app).post('/assignments/500/accept'))
    expect(res.status).toBe(403)
  })
})

describe('POST /assignments/:id/decline (cascade)', () => {
  it('reassigns to the next nearest driver on first decline', async () => {
    // inside the decline tx
    mocked.assignment.findUnique.mockResolvedValueOnce(offered())
    mocked.assignment.update.mockResolvedValueOnce({})
    mocked.driver.update.mockResolvedValueOnce({}) // driver back to ONLINE
    // tries-so-far check
    mocked.assignment.count.mockResolvedValueOnce(1)
    // cascade: assignForOrder reads
    mocked.assignment.findFirst.mockResolvedValueOnce(null)
    mockedRestaurant.getRestaurant.mockResolvedValueOnce({
      id: 99,
      name: 'Pizza',
      lat: 23.78,
      lng: 90.41,
    })
    mocked.assignment.findMany.mockResolvedValueOnce([{ driverId: 1 }]) // blocked set
    mocked.driver.findMany.mockResolvedValueOnce([
      { id: 2, userId: 100, status: 'ONLINE', lat: 23.79, lng: 90.42 },
    ])
    mocked.driver.findUnique.mockResolvedValueOnce({ id: 2, status: 'ONLINE' })
    mocked.assignment.create.mockResolvedValueOnce({ id: 600, orderId: 42, driverId: 2 })
    mocked.driver.update.mockResolvedValueOnce({}) // new driver → ASSIGNED

    const res = await authed(request(app).post('/assignments/500/decline'))
    expect(res.status).toBe(200)
    expect(res.body.cascade).toBe('reassigned')
    expect(res.body.newDriverId).toBe(2)
    expect(mockedEnqueue).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ type: 'delivery.assigned' }),
      expect.any(String),
    )
  })

  it('emits delivery.unassigned when the 3-try cap is hit', async () => {
    mocked.assignment.findUnique.mockResolvedValueOnce(offered())
    mocked.assignment.update.mockResolvedValueOnce({})
    mocked.driver.update.mockResolvedValueOnce({})
    // three prior offers for this order — cap met
    mocked.assignment.count.mockResolvedValueOnce(3)

    const res = await authed(request(app).post('/assignments/500/decline'))
    expect(res.status).toBe(200)
    expect(res.body.cascade).toBe('capped')
    expect(mockedEnqueue).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        type: 'delivery.unassigned',
        payload: expect.objectContaining({ orderId: 42, reason: 'all drivers declined' }),
      }),
      expect.any(String),
    )
  })

  it('emits delivery.unassigned when no drivers remain after declining', async () => {
    mocked.assignment.findUnique.mockResolvedValueOnce(offered())
    mocked.assignment.update.mockResolvedValueOnce({})
    mocked.driver.update.mockResolvedValueOnce({})
    mocked.assignment.count.mockResolvedValueOnce(1)
    // cascade: no candidates
    mocked.assignment.findFirst.mockResolvedValueOnce(null)
    mockedRestaurant.getRestaurant.mockResolvedValueOnce({ id: 99, name: 'X', lat: 0, lng: 0 })
    mocked.assignment.findMany.mockResolvedValueOnce([{ driverId: 1 }])
    mocked.driver.findMany.mockResolvedValueOnce([])

    const res = await authed(request(app).post('/assignments/500/decline'))
    expect(res.status).toBe(200)
    expect(res.body.cascade).toBe('no_drivers')
    expect(mockedEnqueue).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        type: 'delivery.unassigned',
        payload: expect.objectContaining({ reason: 'no online drivers' }),
      }),
      expect.any(String),
    )
  })

  it('409 if not OFFERED', async () => {
    mocked.assignment.findUnique.mockResolvedValueOnce(offered({ state: 'ACCEPTED' }))
    const res = await authed(request(app).post('/assignments/500/decline'))
    expect(res.status).toBe(409)
  })
})

describe('POST /assignments/:id/picked-up', () => {
  it('200 flips ACCEPTED→PICKED_UP + driver→DELIVERING + enqueues delivery.picked_up', async () => {
    mocked.assignment.findUnique.mockResolvedValueOnce(offered({ state: 'ACCEPTED' }))
    mocked.assignment.update.mockResolvedValueOnce(offered({ state: 'PICKED_UP' }))
    mocked.driver.update.mockResolvedValueOnce({})
    const res = await authed(request(app).post('/assignments/500/picked-up'))
    expect(res.status).toBe(200)
    expect(mockedEnqueue).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        type: 'delivery.picked_up',
        payload: expect.objectContaining({ orderId: 42, driverId: 1 }),
      }),
      expect.any(String),
    )
  })

  it('409 if state is not ACCEPTED', async () => {
    mocked.assignment.findUnique.mockResolvedValueOnce(offered())
    const res = await authed(request(app).post('/assignments/500/picked-up'))
    expect(res.status).toBe(409)
  })
})

describe('POST /assignments/:id/delivered', () => {
  it('200 flips PICKED_UP→DELIVERED + driver→ONLINE + enqueues delivery.delivered', async () => {
    mocked.assignment.findUnique.mockResolvedValueOnce(offered({ state: 'PICKED_UP' }))
    mocked.assignment.update.mockResolvedValueOnce(offered({ state: 'DELIVERED' }))
    mocked.driver.update.mockResolvedValueOnce({})
    const res = await authed(request(app).post('/assignments/500/delivered'))
    expect(res.status).toBe(200)
    expect(mocked.driver.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { status: 'ONLINE' },
    })
    expect(mockedEnqueue).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ type: 'delivery.delivered' }),
      expect.any(String),
    )
  })

  it('409 if state is not PICKED_UP', async () => {
    mocked.assignment.findUnique.mockResolvedValueOnce(offered({ state: 'ACCEPTED' }))
    const res = await authed(request(app).post('/assignments/500/delivered'))
    expect(res.status).toBe(409)
  })
})
