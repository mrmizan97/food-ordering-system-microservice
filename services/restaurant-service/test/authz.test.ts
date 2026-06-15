// Phase 8 — authorization tests. The controllers enforce:
//   POST /restaurants                              : RESTAURANT_OWNER (or ADMIN); body ownerId is
//                                                    overridden to caller id for non-admin
//   GET  /restaurants[, /:id, /:id/menu-items, /menu-items/:id]
//                                                  : public (the gateway already required a token)
//   PATCH/DELETE /restaurants/:id                  : owner-of-that-restaurant or ADMIN
//   POST /restaurants/:id/menu-items, PATCH/DELETE /menu-items/:id
//                                                  : owner-of-parent-restaurant or ADMIN
// Anything missing the x-user-id / x-user-role headers on a protected route → 401.

import request from 'supertest'
import type { Test as SupertestTest } from 'supertest'

jest.mock('../src/config/db', () => ({
  prisma: {
    restaurant: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    menuItem: {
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
  restaurant: {
    create: jest.Mock
    findMany: jest.Mock
    findUnique: jest.Mock
    update: jest.Mock
    delete: jest.Mock
  }
  menuItem: {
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

const sampleRestaurant = {
  id: 1,
  ownerId: 42,
  name: 'Test Cafe',
  address: '1 Main St',
  isOpen: true,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
}

describe('authn — missing gateway headers on protected routes', () => {
  // PATCH/DELETE controllers resolve ownership before the authz check, so for those routes
  // the parent restaurant / menu item must exist for the 401 path to actually trigger.

  it('POST /restaurants → 401', async () => {
    const res = await request(app)
      .post('/restaurants')
      .send({ ownerId: 42, name: 'X', address: '1 Main St' })
    expect(res.status).toBe(401)
  })

  it('PATCH /restaurants/:id → 401', async () => {
    mocked.restaurant.findUnique.mockResolvedValueOnce({ ownerId: 42 })
    const res = await request(app).patch('/restaurants/1').send({ name: 'X' })
    expect(res.status).toBe(401)
    expect(mocked.restaurant.update).not.toHaveBeenCalled()
  })

  it('DELETE /restaurants/:id → 401', async () => {
    mocked.restaurant.findUnique.mockResolvedValueOnce({ ownerId: 42 })
    const res = await request(app).delete('/restaurants/1')
    expect(res.status).toBe(401)
    expect(mocked.restaurant.delete).not.toHaveBeenCalled()
  })

  it('POST /restaurants/:id/menu-items → 401', async () => {
    mocked.restaurant.findUnique.mockResolvedValueOnce({ ownerId: 42 })
    const res = await request(app)
      .post('/restaurants/1/menu-items')
      .send({ name: 'X', priceCents: 100 })
    expect(res.status).toBe(401)
    expect(mocked.menuItem.create).not.toHaveBeenCalled()
  })

  it('PATCH /menu-items/:id → 401', async () => {
    mocked.menuItem.findUnique.mockResolvedValueOnce({ restaurant: { ownerId: 42 } })
    const res = await request(app).patch('/menu-items/10').send({ priceCents: 1 })
    expect(res.status).toBe(401)
    expect(mocked.menuItem.update).not.toHaveBeenCalled()
  })

  it('DELETE /menu-items/:id → 401', async () => {
    mocked.menuItem.findUnique.mockResolvedValueOnce({ restaurant: { ownerId: 42 } })
    const res = await request(app).delete('/menu-items/10')
    expect(res.status).toBe(401)
    expect(mocked.menuItem.delete).not.toHaveBeenCalled()
  })
})

describe('POST /restaurants — role enforcement + ownerId anti-spoofing', () => {
  it('CUSTOMER → 403 (cannot create restaurants)', async () => {
    const res = await authed(
      request(app)
        .post('/restaurants')
        .send({ ownerId: 42, name: 'Test Cafe', address: '1 Main St' }),
      7,
      'CUSTOMER',
    )
    expect(res.status).toBe(403)
    expect(mocked.restaurant.create).not.toHaveBeenCalled()
  })

  it('RESTAURANT_OWNER → 201; controller forces ownerId to caller id (anti-spoofing)', async () => {
    mocked.restaurant.create.mockResolvedValueOnce({ ...sampleRestaurant, ownerId: 7 })
    // caller is owner id=7; body lies with ownerId=42 — the service must persist 7
    const res = await authed(
      request(app)
        .post('/restaurants')
        .send({ ownerId: 42, name: 'Test Cafe', address: '1 Main St' }),
      7,
      'RESTAURANT_OWNER',
    )
    expect(res.status).toBe(201)
    expect(mocked.restaurant.create).toHaveBeenCalledWith({
      data: { ownerId: 7, name: 'Test Cafe', address: '1 Main St' },
    })
  })

  it('ADMIN → 201; admin may open a restaurant on behalf of someone else (body ownerId honored)', async () => {
    mocked.restaurant.create.mockResolvedValueOnce(sampleRestaurant)
    const res = await authed(
      request(app)
        .post('/restaurants')
        .send({ ownerId: 42, name: 'Test Cafe', address: '1 Main St' }),
      99,
      'ADMIN',
    )
    expect(res.status).toBe(201)
    expect(mocked.restaurant.create).toHaveBeenCalledWith({
      data: { ownerId: 42, name: 'Test Cafe', address: '1 Main St' },
    })
  })
})

describe('PATCH /restaurants/:id — ownership enforcement', () => {
  it('non-owner RESTAURANT_OWNER → 403', async () => {
    // restaurant belongs to owner 42; caller is owner 99
    mocked.restaurant.findUnique.mockResolvedValueOnce({ ownerId: 42 })
    const res = await authed(
      request(app).patch('/restaurants/1').send({ name: 'Hijacked' }),
      99,
      'RESTAURANT_OWNER',
    )
    expect(res.status).toBe(403)
    expect(mocked.restaurant.update).not.toHaveBeenCalled()
  })

  it('owner → 200', async () => {
    mocked.restaurant.findUnique.mockResolvedValueOnce({ ownerId: 42 })
    mocked.restaurant.update.mockResolvedValueOnce({ ...sampleRestaurant, isOpen: false })
    const res = await authed(
      request(app).patch('/restaurants/1').send({ isOpen: false }),
      42,
      'RESTAURANT_OWNER',
    )
    expect(res.status).toBe(200)
  })

  it('ADMIN → 200 even for restaurants they do not own', async () => {
    mocked.restaurant.findUnique.mockResolvedValueOnce({ ownerId: 42 })
    mocked.restaurant.update.mockResolvedValueOnce({ ...sampleRestaurant, isOpen: false })
    const res = await authed(
      request(app).patch('/restaurants/1').send({ isOpen: false }),
      99,
      'ADMIN',
    )
    expect(res.status).toBe(200)
  })

  it('CUSTOMER whose id != owner → 403', async () => {
    mocked.restaurant.findUnique.mockResolvedValueOnce({ ownerId: 42 })
    const res = await authed(
      request(app).patch('/restaurants/1').send({ name: 'X' }),
      7,
      'CUSTOMER',
    )
    expect(res.status).toBe(403)
  })
})

describe('DELETE /restaurants/:id — ownership enforcement', () => {
  it('non-owner → 403', async () => {
    mocked.restaurant.findUnique.mockResolvedValueOnce({ ownerId: 42 })
    const res = await authed(request(app).delete('/restaurants/1'), 99, 'RESTAURANT_OWNER')
    expect(res.status).toBe(403)
    expect(mocked.restaurant.delete).not.toHaveBeenCalled()
  })

  it('owner → 204', async () => {
    mocked.restaurant.findUnique.mockResolvedValueOnce({ ownerId: 42 })
    mocked.restaurant.delete.mockResolvedValueOnce(sampleRestaurant)
    const res = await authed(request(app).delete('/restaurants/1'), 42, 'RESTAURANT_OWNER')
    expect(res.status).toBe(204)
  })
})

describe('Menu items inherit restaurant ownership', () => {
  it('POST /restaurants/:id/menu-items — non-owner → 403, service is never called', async () => {
    // controller resolves ownership via the parent restaurant
    mocked.restaurant.findUnique.mockResolvedValueOnce({ ownerId: 42 })
    const res = await authed(
      request(app).post('/restaurants/1/menu-items').send({ name: 'X', priceCents: 100 }),
      99,
      'RESTAURANT_OWNER',
    )
    expect(res.status).toBe(403)
    expect(mocked.menuItem.create).not.toHaveBeenCalled()
  })

  it('PATCH /menu-items/:id — non-owner → 403', async () => {
    // controller resolves ownership via the menu item's restaurant
    mocked.menuItem.findUnique.mockResolvedValueOnce({ restaurant: { ownerId: 42 } })
    const res = await authed(
      request(app).patch('/menu-items/10').send({ priceCents: 1 }),
      99,
      'RESTAURANT_OWNER',
    )
    expect(res.status).toBe(403)
    expect(mocked.menuItem.update).not.toHaveBeenCalled()
  })

  it('DELETE /menu-items/:id — owner → 204', async () => {
    mocked.menuItem.findUnique.mockResolvedValueOnce({ restaurant: { ownerId: 42 } })
    mocked.menuItem.delete.mockResolvedValueOnce({ id: 10 })
    const res = await authed(request(app).delete('/menu-items/10'), 42, 'RESTAURANT_OWNER')
    expect(res.status).toBe(204)
  })

  it('DELETE /menu-items/:id — ADMIN can delete anyone\'s menu item', async () => {
    mocked.menuItem.findUnique.mockResolvedValueOnce({ restaurant: { ownerId: 42 } })
    mocked.menuItem.delete.mockResolvedValueOnce({ id: 10 })
    const res = await authed(request(app).delete('/menu-items/10'), 99, 'ADMIN')
    expect(res.status).toBe(204)
  })
})

describe('Public reads stay public — the gateway already required a token', () => {
  // these still go through the gateway in prod (which 401s without a JWT); we test that
  // the service itself doesn't add a redundant 401 layer for browse endpoints.
  it('GET /restaurants — works without identity headers', async () => {
    mocked.restaurant.findMany.mockResolvedValueOnce([])
    const res = await request(app).get('/restaurants')
    expect(res.status).toBe(200)
  })

  it('GET /restaurants/:id — works without identity headers', async () => {
    mocked.restaurant.findUnique.mockResolvedValueOnce(sampleRestaurant)
    const res = await request(app).get('/restaurants/1')
    expect(res.status).toBe(200)
  })

  it('GET /menu-items/:id — works without identity headers', async () => {
    mocked.menuItem.findUnique.mockResolvedValueOnce({ id: 10 })
    const res = await request(app).get('/menu-items/10')
    expect(res.status).toBe(200)
  })
})
