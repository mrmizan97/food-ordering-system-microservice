// Driver lifecycle endpoints — prisma mocked, same pattern as the other services.

import request from 'supertest'
import type { Test as SupertestTest } from 'supertest'

type Role = 'CUSTOMER' | 'RESTAURANT_OWNER' | 'DELIVERY_AGENT' | 'ADMIN'
const authed = (req: SupertestTest, id = 99, role: Role = 'DELIVERY_AGENT') =>
  req.set('x-user-id', String(id)).set('x-user-role', role)

jest.mock('../src/config/db', () => ({
  prisma: {
    driver: {
      findUnique: jest.fn(),
      upsert: jest.fn(),
      update: jest.fn(),
      create: jest.fn(),
    },
    $queryRaw: jest.fn(),
    $disconnect: jest.fn(),
  },
}))

import { createApp } from '../src/app'
import { prisma } from '../src/config/db'

const app = createApp()
const mocked = prisma as unknown as {
  driver: { findUnique: jest.Mock; upsert: jest.Mock; update: jest.Mock; create: jest.Mock }
}

const sampleDriver = (overrides: Record<string, unknown> = {}) => ({
  id: 1,
  userId: 99,
  status: 'OFFLINE',
  lat: null,
  lng: null,
  ratingSum: 0,
  ratingCount: 0,
  rating: 0,
  createdAt: new Date('2026-06-16T00:00:00Z'),
  updatedAt: new Date('2026-06-16T00:00:00Z'),
  ...overrides,
})

describe('GET /drivers/me', () => {
  it('401 with no identity headers', async () => {
    const res = await request(app).get('/drivers/me')
    expect(res.status).toBe(401)
  })

  it('403 when caller is not a DELIVERY_AGENT', async () => {
    const res = await authed(request(app).get('/drivers/me'), 7, 'CUSTOMER')
    expect(res.status).toBe(403)
  })

  it('404 when the driver has never registered yet', async () => {
    mocked.driver.findUnique.mockResolvedValueOnce(null)
    const res = await authed(request(app).get('/drivers/me'))
    expect(res.status).toBe(404)
  })

  it('200 returns the caller\'s driver row', async () => {
    mocked.driver.findUnique.mockResolvedValueOnce(sampleDriver({ status: 'ONLINE' }))
    const res = await authed(request(app).get('/drivers/me'))
    expect(res.status).toBe(200)
    expect(res.body.status).toBe('ONLINE')
  })
})

describe('POST /drivers/online', () => {
  it('200 first-time: creates the driver row via upsert', async () => {
    mocked.driver.findUnique.mockResolvedValueOnce(null)
    mocked.driver.upsert.mockResolvedValueOnce(sampleDriver({ status: 'ONLINE', lat: 23.78, lng: 90.41 }))
    const res = await authed(
      request(app).post('/drivers/online').send({ lat: 23.78, lng: 90.41 }),
    )
    expect(res.status).toBe(200)
    expect(mocked.driver.upsert).toHaveBeenCalledWith({
      where: { userId: 99 },
      create: { userId: 99, status: 'ONLINE', lat: 23.78, lng: 90.41 },
      update: { status: 'ONLINE', lat: 23.78, lng: 90.41 },
    })
  })

  it('200 OFFLINE → ONLINE updates an existing row', async () => {
    mocked.driver.findUnique.mockResolvedValueOnce(sampleDriver({ status: 'OFFLINE' }))
    mocked.driver.upsert.mockResolvedValueOnce(sampleDriver({ status: 'ONLINE' }))
    const res = await authed(
      request(app).post('/drivers/online').send({ lat: 23.78, lng: 90.41 }),
    )
    expect(res.status).toBe(200)
  })

  it('409 when status is mid-delivery (ASSIGNED / PICKING_UP / DELIVERING)', async () => {
    mocked.driver.findUnique.mockResolvedValueOnce(sampleDriver({ status: 'ASSIGNED' }))
    const res = await authed(
      request(app).post('/drivers/online').send({ lat: 23.78, lng: 90.41 }),
    )
    expect(res.status).toBe(409)
    expect(mocked.driver.upsert).not.toHaveBeenCalled()
  })

  it('400 on out-of-range lat', async () => {
    const res = await authed(
      request(app).post('/drivers/online').send({ lat: 200, lng: 0 }),
    )
    expect(res.status).toBe(400)
  })
})

describe('POST /drivers/offline', () => {
  it('200 from ONLINE → OFFLINE', async () => {
    mocked.driver.findUnique.mockResolvedValueOnce(sampleDriver({ status: 'ONLINE' }))
    mocked.driver.update.mockResolvedValueOnce(sampleDriver({ status: 'OFFLINE' }))
    const res = await authed(request(app).post('/drivers/offline'))
    expect(res.status).toBe(200)
  })

  it('409 if mid-delivery', async () => {
    mocked.driver.findUnique.mockResolvedValueOnce(sampleDriver({ status: 'PICKING_UP' }))
    const res = await authed(request(app).post('/drivers/offline'))
    expect(res.status).toBe(409)
  })

  it('404 if the driver has never registered', async () => {
    mocked.driver.findUnique.mockResolvedValueOnce(null)
    const res = await authed(request(app).post('/drivers/offline'))
    expect(res.status).toBe(404)
  })
})

describe('POST /drivers/location', () => {
  it('200 updates lat/lng', async () => {
    mocked.driver.findUnique.mockResolvedValueOnce(sampleDriver({ status: 'ONLINE' }))
    mocked.driver.update.mockResolvedValueOnce(sampleDriver({ status: 'ONLINE', lat: 24, lng: 91 }))
    const res = await authed(
      request(app).post('/drivers/location').send({ lat: 24, lng: 91 }),
    )
    expect(res.status).toBe(200)
    expect(mocked.driver.update).toHaveBeenCalledWith({
      where: { userId: 99 },
      data: { lat: 24, lng: 91 },
    })
  })

  it('404 if driver not registered', async () => {
    mocked.driver.findUnique.mockResolvedValueOnce(null)
    const res = await authed(
      request(app).post('/drivers/location').send({ lat: 24, lng: 91 }),
    )
    expect(res.status).toBe(404)
  })
})
