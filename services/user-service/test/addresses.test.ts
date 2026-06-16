// Block A — addresses HTTP layer tests. Prisma mocked, same pattern as users.test.ts.

import request from 'supertest'
import type { Test as SupertestTest } from 'supertest'

type Role = 'CUSTOMER' | 'RESTAURANT_OWNER' | 'DELIVERY_AGENT' | 'ADMIN'
const authed = (req: SupertestTest, id = 7, role: Role = 'CUSTOMER') =>
  req.set('x-user-id', String(id)).set('x-user-role', role)

// $transaction is invoked as `prisma.$transaction(async (tx) => { ... })`. The
// mock just calls the callback with the same prisma stub — equivalent to a
// no-op tx wrapper, which is correct for unit tests where we only care about
// the call shape.
jest.mock('../src/config/db', () => {
  const prisma: Record<string, unknown> = {
    address: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      delete: jest.fn(),
      count: jest.fn(),
    },
    $queryRaw: jest.fn(),
    $disconnect: jest.fn(),
  }
  prisma.$transaction = jest.fn(async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma))
  return { prisma }
})

import { createApp } from '../src/app'
import { prisma } from '../src/config/db'

const app = createApp()
const mocked = prisma as unknown as {
  address: {
    findMany: jest.Mock
    findUnique: jest.Mock
    create: jest.Mock
    update: jest.Mock
    updateMany: jest.Mock
    delete: jest.Mock
    count: jest.Mock
  }
  $transaction: jest.Mock
}

const sampleAddress = (overrides: Record<string, unknown> = {}) => ({
  id: 1,
  userId: 7,
  label: 'home',
  line1: '5 panda lane',
  line2: null,
  city: 'Dhaka',
  postalCode: '1207',
  lat: 23.78,
  lng: 90.41,
  isDefault: false,
  createdAt: new Date('2026-06-16T00:00:00Z'),
  updatedAt: new Date('2026-06-16T00:00:00Z'),
  ...overrides,
})

afterEach(() => {
  jest.clearAllMocks()
})

describe('GET /users/me/addresses', () => {
  it('401 if no caller identity', async () => {
    const res = await request(app).get('/users/me/addresses')
    expect(res.status).toBe(401)
    expect(mocked.address.findMany).not.toHaveBeenCalled()
  })

  it('200 with the caller\'s own addresses, isDefault first', async () => {
    mocked.address.findMany.mockResolvedValueOnce([sampleAddress({ isDefault: true })])
    const res = await authed(request(app).get('/users/me/addresses'))
    expect(res.status).toBe(200)
    expect(mocked.address.findMany).toHaveBeenCalledWith({
      where: { userId: 7 },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    })
    expect(res.body).toHaveLength(1)
  })

  it('200 with an empty list for a new user', async () => {
    mocked.address.findMany.mockResolvedValueOnce([])
    const res = await authed(request(app).get('/users/me/addresses'))
    expect(res.status).toBe(200)
    expect(res.body).toEqual([])
  })
})

describe('POST /users/me/addresses', () => {
  it('201 on valid payload; first-ever address becomes the default', async () => {
    mocked.address.count.mockResolvedValueOnce(0)
    mocked.address.create.mockResolvedValueOnce(sampleAddress({ isDefault: true }))
    const res = await authed(
      request(app).post('/users/me/addresses').send({
        label: 'home',
        line1: '5 panda lane',
        city: 'Dhaka',
      }),
    )
    expect(res.status).toBe(201)
    expect(mocked.address.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ isDefault: true, userId: 7 }),
      }),
    )
  })

  it('subsequent addresses do NOT auto-default', async () => {
    mocked.address.count.mockResolvedValueOnce(2)
    mocked.address.create.mockResolvedValueOnce(sampleAddress())
    const res = await authed(
      request(app).post('/users/me/addresses').send({
        label: 'office',
        line1: 'tower B',
        city: 'Dhaka',
      }),
    )
    expect(res.status).toBe(201)
    expect(mocked.address.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ isDefault: false, userId: 7 }),
      }),
    )
    expect(mocked.address.updateMany).not.toHaveBeenCalled()
  })

  it('explicit isDefault:true unsets every other default in the same tx', async () => {
    mocked.address.count.mockResolvedValueOnce(3)
    mocked.address.updateMany.mockResolvedValueOnce({ count: 1 })
    mocked.address.create.mockResolvedValueOnce(sampleAddress({ isDefault: true }))
    const res = await authed(
      request(app).post('/users/me/addresses').send({
        label: 'beach house',
        line1: 'plot 1',
        city: "Cox's Bazar",
        isDefault: true,
      }),
    )
    expect(res.status).toBe(201)
    expect(mocked.address.updateMany).toHaveBeenCalledWith({
      where: { userId: 7, isDefault: true },
      data: { isDefault: false },
    })
    expect(mocked.$transaction).toHaveBeenCalledTimes(1)
  })

  it('400 on missing required field', async () => {
    const res = await authed(
      request(app).post('/users/me/addresses').send({ label: 'home' }),
    )
    expect(res.status).toBe(400)
    expect(mocked.address.create).not.toHaveBeenCalled()
  })

  it('400 on out-of-range latitude', async () => {
    const res = await authed(
      request(app).post('/users/me/addresses').send({
        label: 'home',
        line1: '1 main',
        city: 'Dhaka',
        lat: 200,
        lng: 0,
      }),
    )
    expect(res.status).toBe(400)
  })
})

describe('GET /users/me/addresses/:id', () => {
  it('404 if the address belongs to another user', async () => {
    mocked.address.findUnique.mockResolvedValueOnce(sampleAddress({ userId: 99 }))
    const res = await authed(request(app).get('/users/me/addresses/1'))
    expect(res.status).toBe(404)
  })

  it('200 if it is mine', async () => {
    mocked.address.findUnique.mockResolvedValueOnce(sampleAddress())
    const res = await authed(request(app).get('/users/me/addresses/1'))
    expect(res.status).toBe(200)
    expect(res.body.id).toBe(1)
  })
})

describe('PATCH /users/me/addresses/:id', () => {
  it('200 on partial update', async () => {
    mocked.address.findUnique.mockResolvedValueOnce(sampleAddress())
    mocked.address.update.mockResolvedValueOnce(sampleAddress({ label: 'home (new)' }))
    const res = await authed(
      request(app).patch('/users/me/addresses/1').send({ label: 'home (new)' }),
    )
    expect(res.status).toBe(200)
    expect(res.body.label).toBe('home (new)')
  })

  it('promoting to default unsets every OTHER default for the same user', async () => {
    mocked.address.findUnique.mockResolvedValueOnce(sampleAddress())
    mocked.address.updateMany.mockResolvedValueOnce({ count: 1 })
    mocked.address.update.mockResolvedValueOnce(sampleAddress({ isDefault: true }))
    const res = await authed(
      request(app).patch('/users/me/addresses/1').send({ isDefault: true }),
    )
    expect(res.status).toBe(200)
    expect(mocked.address.updateMany).toHaveBeenCalledWith({
      where: { userId: 7, isDefault: true, NOT: { id: 1 } },
      data: { isDefault: false },
    })
  })

  it('404 if patching someone else\'s address', async () => {
    mocked.address.findUnique.mockResolvedValueOnce(sampleAddress({ userId: 99 }))
    const res = await authed(
      request(app).patch('/users/me/addresses/1').send({ label: 'theft' }),
    )
    expect(res.status).toBe(404)
    expect(mocked.address.update).not.toHaveBeenCalled()
  })
})

describe('DELETE /users/me/addresses/:id', () => {
  it('204 on success', async () => {
    mocked.address.findUnique.mockResolvedValueOnce(sampleAddress())
    mocked.address.delete.mockResolvedValueOnce(sampleAddress())
    const res = await authed(request(app).delete('/users/me/addresses/1'))
    expect(res.status).toBe(204)
  })

  it('404 if not mine', async () => {
    mocked.address.findUnique.mockResolvedValueOnce(sampleAddress({ userId: 99 }))
    const res = await authed(request(app).delete('/users/me/addresses/1'))
    expect(res.status).toBe(404)
    expect(mocked.address.delete).not.toHaveBeenCalled()
  })
})
