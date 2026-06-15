// integration tests for the HTTP layer with prisma mocked — no database needed.
// the mock factory below replaces `src/config/db`'s `prisma` export with jest.fn()s,
// so every controller → service → prisma call is inspectable and controllable.

import request from 'supertest'
import type { Test as SupertestTest } from 'supertest'
import { Prisma } from '@prisma/client'

// helper for tests that need the gateway's identity headers — the controllers now
// enforce authz reading x-user-id/x-user-role, so a vanilla request would 401.
// defaults to ADMIN id=1 so existing pre-authz tests keep exercising the happy path;
// authz-specific tests override with a real role.
type Role = 'CUSTOMER' | 'RESTAURANT_OWNER' | 'DELIVERY_AGENT' | 'ADMIN'
const authed = (req: SupertestTest, id = 1, role: Role = 'ADMIN') =>
  req.set('x-user-id', String(id)).set('x-user-role', role)

jest.mock('../src/config/db', () => ({
  prisma: {
    user: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    $queryRaw: jest.fn(),
    $disconnect: jest.fn(),
  },
}))

// import AFTER the mock so the service picks up the mocked prisma
import { createApp } from '../src/app'
import { prisma } from '../src/config/db'

const app = createApp()
const mocked = prisma as unknown as {
  user: {
    create: jest.Mock
    findMany: jest.Mock
    findUnique: jest.Mock
    update: jest.Mock
    delete: jest.Mock
  }
  $queryRaw: jest.Mock
}

const sampleUser = {
  id: 1,
  name: 'Mizan',
  email: 'mizan@test.com',
  phone: null,
  role: 'CUSTOMER' as const,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
}

// helper to build the Prisma error class used by the error handler's instanceof check
const prismaError = (code: string, msg = 'mock prisma error') =>
  new Prisma.PrismaClientKnownRequestError(msg, { code, clientVersion: '5.22.0' })

describe('GET /health', () => {
  it('200 when db query resolves', async () => {
    mocked.$queryRaw.mockResolvedValueOnce([{ '?column?': 1 }])
    const res = await request(app).get('/health')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ status: 'ok', service: 'user-service', db: 'up' })
  })

  it('503 when db query rejects', async () => {
    mocked.$queryRaw.mockRejectedValueOnce(new Error('conn refused'))
    const res = await request(app).get('/health')
    expect(res.status).toBe(503)
    expect(res.body.db).toBe('down')
  })
})

describe('POST /users', () => {
  it('201 on valid payload', async () => {
    mocked.user.create.mockResolvedValueOnce(sampleUser)
    const res = await authed(
      request(app).post('/users').send({ name: 'Mizan', email: 'mizan@test.com' }),
    )
    expect(res.status).toBe(201)
    expect(res.body.id).toBe(1)
    expect(mocked.user.create).toHaveBeenCalledWith({
      data: { name: 'Mizan', email: 'mizan@test.com' },
    })
  })

  it('400 on invalid payload (Zod validator runs before prisma)', async () => {
    const res = await authed(request(app).post('/users').send({ name: '', email: 'bad' }))
    expect(res.status).toBe(400)
    expect(res.body.error).toHaveProperty('name')
    expect(res.body.error).toHaveProperty('email')
    expect(mocked.user.create).not.toHaveBeenCalled()
  })

  it('409 when prisma raises P2002 (duplicate email)', async () => {
    mocked.user.create.mockRejectedValueOnce(prismaError('P2002'))
    const res = await authed(
      request(app).post('/users').send({ name: 'A', email: 'dup@test.com' }),
    )
    expect(res.status).toBe(409)
    expect(res.body.error).toBe('unique constraint violation')
  })
})

describe('GET /users', () => {
  it('returns list', async () => {
    mocked.user.findMany.mockResolvedValueOnce([sampleUser])
    const res = await authed(request(app).get('/users'))
    expect(res.status).toBe(200)
    expect(res.body).toHaveLength(1)
    expect(mocked.user.findMany).toHaveBeenCalledWith({ orderBy: { createdAt: 'desc' } })
  })
})

describe('GET /users/:id', () => {
  it('200 when found', async () => {
    mocked.user.findUnique.mockResolvedValueOnce(sampleUser)
    const res = await authed(request(app).get('/users/1'))
    expect(res.status).toBe(200)
    expect(res.body.id).toBe(1)
    expect(mocked.user.findUnique).toHaveBeenCalledWith({ where: { id: 1 } })
  })

  it('400 on non-numeric id (parseId guard)', async () => {
    const res = await authed(request(app).get('/users/abc'))
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('id must be a positive integer')
    expect(mocked.user.findUnique).not.toHaveBeenCalled()
  })

  it('404 when service throws NotFound', async () => {
    mocked.user.findUnique.mockResolvedValueOnce(null)
    const res = await authed(request(app).get('/users/9999'))
    expect(res.status).toBe(404)
    expect(res.body.error).toBe('user not found')
  })
})

describe('PATCH /users/:id', () => {
  it('200 on success', async () => {
    mocked.user.update.mockResolvedValueOnce({ ...sampleUser, name: 'New' })
    const res = await authed(request(app).patch('/users/1').send({ name: 'New' }))
    expect(res.status).toBe(200)
    expect(res.body.name).toBe('New')
    expect(mocked.user.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { name: 'New' } })
  })

  it('404 when prisma raises P2025 (record not found)', async () => {
    mocked.user.update.mockRejectedValueOnce(prismaError('P2025'))
    const res = await authed(request(app).patch('/users/9999').send({ name: 'X' }))
    expect(res.status).toBe(404)
  })
})

describe('DELETE /users/:id', () => {
  it('204 on success', async () => {
    mocked.user.delete.mockResolvedValueOnce(sampleUser)
    const res = await authed(request(app).delete('/users/1'))
    expect(res.status).toBe(204)
    expect(res.body).toEqual({})
    expect(mocked.user.delete).toHaveBeenCalledWith({ where: { id: 1 } })
  })

  it('404 when prisma raises P2025', async () => {
    mocked.user.delete.mockRejectedValueOnce(prismaError('P2025'))
    const res = await authed(request(app).delete('/users/9999'))
    expect(res.status).toBe(404)
  })
})

// /users/me trusts x-user-id set by the gateway after JWT verification.
// requests without that header have bypassed the gateway and must be rejected.
describe('GET /users/me', () => {
  it('200 and resolves to the user the gateway header points at', async () => {
    mocked.user.findUnique.mockResolvedValueOnce(sampleUser)
    const res = await authed(request(app).get('/users/me'), 1, 'CUSTOMER')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ ...sampleUser, createdAt: sampleUser.createdAt.toISOString(), updatedAt: sampleUser.updatedAt.toISOString() })
    expect(mocked.user.findUnique).toHaveBeenCalledWith({ where: { id: 1 } })
  })

  it('401 when the gateway header is missing (request bypassed the gateway)', async () => {
    const res = await request(app).get('/users/me')
    expect(res.status).toBe(401)
    expect(res.body).toEqual({ error: 'missing caller identity' })
    expect(mocked.user.findUnique).not.toHaveBeenCalled()
  })

  it('401 when the gateway header is garbage', async () => {
    const res = await request(app)
      .get('/users/me')
      .set('x-user-id', 'not-a-number')
      .set('x-user-role', 'CUSTOMER')
    expect(res.status).toBe(401)
    expect(mocked.user.findUnique).not.toHaveBeenCalled()
  })

  it('404 if the user the header points at no longer exists', async () => {
    mocked.user.findUnique.mockResolvedValueOnce(null)
    const res = await authed(request(app).get('/users/me'), 999, 'CUSTOMER')
    expect(res.status).toBe(404)
  })
})

describe('PATCH /users/me', () => {
  it('200 and updates the user the gateway header points at — never the body id', async () => {
    mocked.user.update.mockResolvedValueOnce({ ...sampleUser, phone: '01900000000' })
    const res = await authed(
      // a malicious client tries to slip an id; the service must ignore it
      request(app).patch('/users/me').send({ phone: '01900000000', id: 999 }),
      1,
      'CUSTOMER',
    )
    expect(res.status).toBe(200)
    expect(mocked.user.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { phone: '01900000000' } })
  })

  it('401 when the gateway header is missing', async () => {
    const res = await request(app).patch('/users/me').send({ phone: '019' })
    expect(res.status).toBe(401)
    expect(mocked.user.update).not.toHaveBeenCalled()
  })

  it('400 on invalid body even with a valid caller', async () => {
    const res = await authed(
      request(app).patch('/users/me').send({ email: 'not-email' }),
      1,
      'CUSTOMER',
    )
    expect(res.status).toBe(400)
    expect(mocked.user.update).not.toHaveBeenCalled()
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
})
