// Phase 8 — authorization tests. The controllers enforce:
//   POST /users, GET /users         : ADMIN only
//   GET/PATCH/DELETE /users/:id     : self or ADMIN
//   GET/PATCH /users/me             : any authed caller (acts on caller id)
// Anything missing the x-user-id / x-user-role headers is treated as a request that
// bypassed the gateway → 401.

import request from 'supertest'
import type { Test as SupertestTest } from 'supertest'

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
}

type Role = 'CUSTOMER' | 'RESTAURANT_OWNER' | 'DELIVERY_AGENT' | 'ADMIN'
const authed = (req: SupertestTest, id: number, role: Role) =>
  req.set('x-user-id', String(id)).set('x-user-role', role)

const sampleUser = {
  id: 1,
  name: 'Alice',
  email: 'alice@test.com',
  phone: null,
  role: 'CUSTOMER' as const,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
}

describe('authn — missing gateway headers', () => {
  // every protected endpoint should 401 when the gateway headers are absent.
  // POST/PATCH carry valid bodies so the Zod validator passes and we reach the controller.
  const validUser = { name: 'Alice', email: 'alice@test.com' }
  const validPatch = { name: 'Alice' }
  it.each([
    ['post', '/users', validUser],
    ['get', '/users', null],
    ['get', '/users/1', null],
    ['patch', '/users/1', validPatch],
    ['delete', '/users/1', null],
    ['get', '/users/me', null],
    ['patch', '/users/me', validPatch],
  ] as const)('%s %s → 401 without headers', async (verb, path, body) => {
    const r = (request(app) as unknown as Record<string, (p: string) => SupertestTest>)[verb](path)
    const res = await (body ? r.send(body) : r)
    expect(res.status).toBe(401)
    expect(res.body.error).toMatch(/missing caller/)
  })

  it('400/401: junk role is rejected as 401, never silently treated as a valid role', async () => {
    const res = await request(app)
      .get('/users')
      .set('x-user-id', '1')
      .set('x-user-role', 'SUPERADMIN')
    expect(res.status).toBe(401)
    expect(res.body.error).toBe('missing caller role')
  })
})

describe('admin-only endpoints', () => {
  it('POST /users — CUSTOMER → 403 (direct user create is admin-only; public path is /auth/register)', async () => {
    const res = await authed(
      request(app).post('/users').send({ name: 'Alice', email: 'alice@test.com' }),
      1,
      'CUSTOMER',
    )
    expect(res.status).toBe(403)
    expect(mocked.user.create).not.toHaveBeenCalled()
  })

  it('POST /users — RESTAURANT_OWNER → 403', async () => {
    const res = await authed(
      request(app).post('/users').send({ name: 'Alice', email: 'alice@test.com' }),
      1,
      'RESTAURANT_OWNER',
    )
    expect(res.status).toBe(403)
  })

  it('POST /users — ADMIN → 201', async () => {
    mocked.user.create.mockResolvedValueOnce(sampleUser)
    const res = await authed(
      request(app).post('/users').send({ name: 'Alice', email: 'alice@test.com' }),
      99,
      'ADMIN',
    )
    expect(res.status).toBe(201)
  })

  it('GET /users — non-admin → 403', async () => {
    const res = await authed(request(app).get('/users'), 1, 'CUSTOMER')
    expect(res.status).toBe(403)
    expect(mocked.user.findMany).not.toHaveBeenCalled()
  })
})

describe('self-or-admin endpoints', () => {
  it('GET /users/:id — caller != target and not admin → 403', async () => {
    const res = await authed(request(app).get('/users/1'), 2, 'CUSTOMER')
    expect(res.status).toBe(403)
    expect(mocked.user.findUnique).not.toHaveBeenCalled()
  })

  it('GET /users/:id — caller == target → 200', async () => {
    mocked.user.findUnique.mockResolvedValueOnce(sampleUser)
    const res = await authed(request(app).get('/users/1'), 1, 'CUSTOMER')
    expect(res.status).toBe(200)
  })

  it('GET /users/:id — admin can read anyone', async () => {
    mocked.user.findUnique.mockResolvedValueOnce(sampleUser)
    const res = await authed(request(app).get('/users/1'), 99, 'ADMIN')
    expect(res.status).toBe(200)
  })

  it('PATCH /users/:id — caller != target → 403, no DB update', async () => {
    const res = await authed(
      request(app).patch('/users/1').send({ name: 'pwned' }),
      2,
      'CUSTOMER',
    )
    expect(res.status).toBe(403)
    expect(mocked.user.update).not.toHaveBeenCalled()
  })

  it('DELETE /users/:id — caller != target → 403, no DB delete', async () => {
    const res = await authed(request(app).delete('/users/1'), 2, 'CUSTOMER')
    expect(res.status).toBe(403)
    expect(mocked.user.delete).not.toHaveBeenCalled()
  })

  it('DELETE /users/:id — admin can delete anyone', async () => {
    mocked.user.delete.mockResolvedValueOnce(sampleUser)
    const res = await authed(request(app).delete('/users/1'), 99, 'ADMIN')
    expect(res.status).toBe(204)
  })
})

describe('/users/me ignores body id (anti-spoofing)', () => {
  it('PATCH /users/me with a body id targeting another user still updates the caller', async () => {
    mocked.user.update.mockResolvedValueOnce({ ...sampleUser, phone: '555-0001' })
    await authed(
      request(app).patch('/users/me').send({ id: 999, phone: '555-0001' }),
      1,
      'CUSTOMER',
    )
    // controller passes caller id (1) — never the body id (999) — to the service
    expect(mocked.user.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { phone: '555-0001' },
    })
  })
})
