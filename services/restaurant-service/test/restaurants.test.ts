// integration tests for the HTTP layer with prisma mocked — no database needed.
// the mock factory below replaces `src/config/db`'s `prisma` export with jest.fn()s,
// so every controller → service → prisma call is inspectable and controllable.

import request from 'supertest'
import type { Test as SupertestTest } from 'supertest'
import { Prisma } from '@prisma/client'

// helper for tests that need the gateway's identity headers — controllers enforce authz
// off x-user-id/x-user-role, so a vanilla request would 401. Defaults to ADMIN so existing
// pre-authz tests keep working; authz-specific tests override the role.
type Role = 'CUSTOMER' | 'RESTAURANT_OWNER' | 'DELIVERY_AGENT' | 'ADMIN'
const authed = (req: SupertestTest, id = 1, role: Role = 'ADMIN') =>
  req.set('x-user-id', String(id)).set('x-user-role', role)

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
    menuItemCategory: {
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
  restaurant: {
    create: jest.Mock
    findMany: jest.Mock
    findUnique: jest.Mock
    update: jest.Mock
    delete: jest.Mock
  }
  menuItemCategory: {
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
  $queryRaw: jest.Mock
}

const sampleRestaurant = {
  id: 1,
  ownerId: 42,
  name: 'Pizza Place',
  address: '1 Main St',
  isOpen: true,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
}

const sampleMenuItem = {
  id: 10,
  restaurantId: 1,
  name: 'Margherita',
  description: null,
  priceCents: 1299,
  isAvailable: true,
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
    expect(res.body).toEqual({ status: 'ok', service: 'restaurant-service', db: 'up' })
  })

  it('503 when db query rejects', async () => {
    mocked.$queryRaw.mockRejectedValueOnce(new Error('conn refused'))
    const res = await request(app).get('/health')
    expect(res.status).toBe(503)
    expect(res.body.db).toBe('down')
  })
})

describe('POST /restaurants', () => {
  it('201 on valid payload', async () => {
    mocked.restaurant.create.mockResolvedValueOnce(sampleRestaurant)
    // admin role keeps the body-supplied ownerId; an owner caller would have it forced to their id
    const res = await authed(
      request(app)
        .post('/restaurants')
        .send({ ownerId: 42, name: 'Pizza Place', address: '1 Main St' }),
    )
    expect(res.status).toBe(201)
    expect(res.body.id).toBe(1)
    expect(mocked.restaurant.create).toHaveBeenCalledWith({
      data: { ownerId: 42, name: 'Pizza Place', address: '1 Main St' },
    })
  })

  it('400 on invalid payload (Zod validator runs before prisma)', async () => {
    const res = await authed(
      request(app).post('/restaurants').send({ ownerId: -1, name: '', address: '' }),
    )
    expect(res.status).toBe(400)
    expect(res.body.error).toHaveProperty('ownerId')
    expect(res.body.error).toHaveProperty('name')
    expect(res.body.error).toHaveProperty('address')
    expect(mocked.restaurant.create).not.toHaveBeenCalled()
  })
})

describe('GET /restaurants', () => {
  it('returns list with no filters', async () => {
    mocked.restaurant.findMany.mockResolvedValueOnce([sampleRestaurant])
    const res = await request(app).get('/restaurants')
    expect(res.status).toBe(200)
    expect(res.body).toHaveLength(1)
    expect(mocked.restaurant.findMany).toHaveBeenCalledWith({
      where: {},
      orderBy: { createdAt: 'desc' },
    })
  })

  // Block B — query-string filters land on the prisma `where` clause.
  it('filters by ?cuisine=Italian', async () => {
    mocked.restaurant.findMany.mockResolvedValueOnce([])
    const res = await request(app).get('/restaurants').query({ cuisine: 'Italian' })
    expect(res.status).toBe(200)
    expect(mocked.restaurant.findMany).toHaveBeenCalledWith({
      where: { cuisine: 'Italian' },
      orderBy: { createdAt: 'desc' },
    })
  })

  it('filters by ?openNow=true', async () => {
    mocked.restaurant.findMany.mockResolvedValueOnce([])
    const res = await request(app).get('/restaurants').query({ openNow: 'true' })
    expect(res.status).toBe(200)
    expect(mocked.restaurant.findMany).toHaveBeenCalledWith({
      where: { isOpen: true },
      orderBy: { createdAt: 'desc' },
    })
  })

  it('filters by ?minRating=4', async () => {
    mocked.restaurant.findMany.mockResolvedValueOnce([])
    const res = await request(app).get('/restaurants').query({ minRating: '4' })
    expect(res.status).toBe(200)
    expect(mocked.restaurant.findMany).toHaveBeenCalledWith({
      where: { rating: { gte: 4 } },
      orderBy: { createdAt: 'desc' },
    })
  })

  it('combines all three filters', async () => {
    mocked.restaurant.findMany.mockResolvedValueOnce([])
    const res = await request(app)
      .get('/restaurants')
      .query({ cuisine: 'Thai', openNow: 'true', minRating: '4.5' })
    expect(res.status).toBe(200)
    expect(mocked.restaurant.findMany).toHaveBeenCalledWith({
      where: { cuisine: 'Thai', isOpen: true, rating: { gte: 4.5 } },
      orderBy: { createdAt: 'desc' },
    })
  })

  it('400 on minRating > 5', async () => {
    const res = await request(app).get('/restaurants').query({ minRating: '7' })
    expect(res.status).toBe(400)
    expect(mocked.restaurant.findMany).not.toHaveBeenCalled()
  })

  it('400 on garbage openNow value', async () => {
    const res = await request(app).get('/restaurants').query({ openNow: 'maybe' })
    expect(res.status).toBe(400)
  })

  it('openNow=false is accepted but does not constrain the query (full list)', async () => {
    mocked.restaurant.findMany.mockResolvedValueOnce([])
    const res = await request(app).get('/restaurants').query({ openNow: 'false' })
    expect(res.status).toBe(200)
    expect(mocked.restaurant.findMany).toHaveBeenCalledWith({
      where: {},
      orderBy: { createdAt: 'desc' },
    })
  })
})

describe('GET /restaurants/:id', () => {
  it('200 when found', async () => {
    mocked.restaurant.findUnique.mockResolvedValueOnce(sampleRestaurant)
    const res = await request(app).get('/restaurants/1')
    expect(res.status).toBe(200)
    expect(res.body.id).toBe(1)
    expect(mocked.restaurant.findUnique).toHaveBeenCalledWith({ where: { id: 1 } })
  })

  it('400 on non-numeric id (parseId guard)', async () => {
    const res = await request(app).get('/restaurants/abc')
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('id must be a positive integer')
    expect(mocked.restaurant.findUnique).not.toHaveBeenCalled()
  })

  it('404 when service throws NotFound', async () => {
    mocked.restaurant.findUnique.mockResolvedValueOnce(null)
    const res = await request(app).get('/restaurants/9999')
    expect(res.status).toBe(404)
    expect(res.body.error).toBe('restaurant not found')
  })
})

describe('PATCH /restaurants/:id', () => {
  it('200 on success', async () => {
    // controller looks up the owner first (findOwnerId), then updates
    mocked.restaurant.findUnique.mockResolvedValueOnce({ ownerId: 42 })
    mocked.restaurant.update.mockResolvedValueOnce({ ...sampleRestaurant, isOpen: false })
    const res = await authed(request(app).patch('/restaurants/1').send({ isOpen: false }))
    expect(res.status).toBe(200)
    expect(res.body.isOpen).toBe(false)
    expect(mocked.restaurant.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { isOpen: false },
    })
  })

  it('404 when restaurant does not exist (ownership lookup misses)', async () => {
    mocked.restaurant.findUnique.mockResolvedValueOnce(null)
    const res = await authed(request(app).patch('/restaurants/9999').send({ name: 'X' }))
    expect(res.status).toBe(404)
    expect(mocked.restaurant.update).not.toHaveBeenCalled()
  })
})

describe('DELETE /restaurants/:id', () => {
  it('204 on success', async () => {
    mocked.restaurant.findUnique.mockResolvedValueOnce({ ownerId: 42 })
    mocked.restaurant.delete.mockResolvedValueOnce(sampleRestaurant)
    const res = await authed(request(app).delete('/restaurants/1'))
    expect(res.status).toBe(204)
    expect(res.body).toEqual({})
    expect(mocked.restaurant.delete).toHaveBeenCalledWith({ where: { id: 1 } })
  })

  it('404 when restaurant does not exist (ownership lookup misses)', async () => {
    mocked.restaurant.findUnique.mockResolvedValueOnce(null)
    const res = await authed(request(app).delete('/restaurants/9999'))
    expect(res.status).toBe(404)
    expect(mocked.restaurant.delete).not.toHaveBeenCalled()
  })
})

describe('POST /restaurants/:id/menu-items', () => {
  it('201 on valid payload, parent exists', async () => {
    // first call: controller's ownership lookup; second call: service's parent-exists check
    mocked.restaurant.findUnique
      .mockResolvedValueOnce({ ownerId: 42 })
      .mockResolvedValueOnce(sampleRestaurant)
    mocked.menuItem.create.mockResolvedValueOnce(sampleMenuItem)
    const res = await authed(
      request(app).post('/restaurants/1/menu-items').send({ name: 'Margherita', priceCents: 1299 }),
    )
    expect(res.status).toBe(201)
    expect(res.body.id).toBe(10)
    expect(mocked.menuItem.create).toHaveBeenCalledWith({
      data: { name: 'Margherita', priceCents: 1299, restaurantId: 1 },
    })
  })

  it('404 when parent restaurant does not exist', async () => {
    // controller's ownership lookup misses → 404 before service even runs
    mocked.restaurant.findUnique.mockResolvedValueOnce(null)
    const res = await authed(
      request(app).post('/restaurants/9999/menu-items').send({ name: 'X', priceCents: 100 }),
    )
    expect(res.status).toBe(404)
    expect(res.body.error).toBe('restaurant not found')
    expect(mocked.menuItem.create).not.toHaveBeenCalled()
  })

  it('400 on invalid payload (negative price)', async () => {
    const res = await authed(
      request(app).post('/restaurants/1/menu-items').send({ name: 'X', priceCents: -1 }),
    )
    expect(res.status).toBe(400)
    expect(res.body.error).toHaveProperty('priceCents')
    expect(mocked.restaurant.findUnique).not.toHaveBeenCalled()
  })
})

describe('GET /restaurants/:id/menu-items', () => {
  it('returns list scoped to restaurant', async () => {
    mocked.restaurant.findUnique.mockResolvedValueOnce(sampleRestaurant)
    mocked.menuItem.findMany.mockResolvedValueOnce([sampleMenuItem])
    const res = await request(app).get('/restaurants/1/menu-items')
    expect(res.status).toBe(200)
    expect(res.body).toHaveLength(1)
    expect(mocked.menuItem.findMany).toHaveBeenCalledWith({
      where: { restaurantId: 1 },
      orderBy: { createdAt: 'desc' },
    })
  })

  it('404 when parent restaurant does not exist', async () => {
    mocked.restaurant.findUnique.mockResolvedValueOnce(null)
    const res = await request(app).get('/restaurants/9999/menu-items')
    expect(res.status).toBe(404)
    expect(mocked.menuItem.findMany).not.toHaveBeenCalled()
  })
})

describe('GET /menu-items/:id', () => {
  it('200 when found', async () => {
    mocked.menuItem.findUnique.mockResolvedValueOnce(sampleMenuItem)
    const res = await request(app).get('/menu-items/10')
    expect(res.status).toBe(200)
    expect(res.body.id).toBe(10)
    expect(mocked.menuItem.findUnique).toHaveBeenCalledWith({ where: { id: 10 } })
  })

  it('404 when service throws NotFound', async () => {
    mocked.menuItem.findUnique.mockResolvedValueOnce(null)
    const res = await request(app).get('/menu-items/9999')
    expect(res.status).toBe(404)
    expect(res.body.error).toBe('menu item not found')
  })
})

describe('PATCH /menu-items/:id', () => {
  it('200 on success', async () => {
    // controller resolves owner via menu item → restaurant → ownerId before updating
    mocked.menuItem.findUnique.mockResolvedValueOnce({ restaurant: { ownerId: 42 } })
    mocked.menuItem.update.mockResolvedValueOnce({ ...sampleMenuItem, priceCents: 1499 })
    const res = await authed(request(app).patch('/menu-items/10').send({ priceCents: 1499 }))
    expect(res.status).toBe(200)
    expect(res.body.priceCents).toBe(1499)
    expect(mocked.menuItem.update).toHaveBeenCalledWith({
      where: { id: 10 },
      data: { priceCents: 1499 },
    })
  })

  it('404 when menu item does not exist (ownership lookup misses)', async () => {
    mocked.menuItem.findUnique.mockResolvedValueOnce(null)
    const res = await authed(request(app).patch('/menu-items/9999').send({ priceCents: 500 }))
    expect(res.status).toBe(404)
    expect(mocked.menuItem.update).not.toHaveBeenCalled()
  })
})

describe('DELETE /menu-items/:id', () => {
  it('204 on success', async () => {
    mocked.menuItem.findUnique.mockResolvedValueOnce({ restaurant: { ownerId: 42 } })
    mocked.menuItem.delete.mockResolvedValueOnce(sampleMenuItem)
    const res = await authed(request(app).delete('/menu-items/10'))
    expect(res.status).toBe(204)
    expect(res.body).toEqual({})
    expect(mocked.menuItem.delete).toHaveBeenCalledWith({ where: { id: 10 } })
  })

  it('404 when menu item does not exist (ownership lookup misses)', async () => {
    mocked.menuItem.findUnique.mockResolvedValueOnce(null)
    const res = await authed(request(app).delete('/menu-items/9999'))
    expect(res.status).toBe(404)
    expect(mocked.menuItem.delete).not.toHaveBeenCalled()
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

// Block B — menu-item categories nested under their parent restaurant.
const sampleCategory = (overrides: Record<string, unknown> = {}) => ({
  id: 10,
  restaurantId: 1,
  name: 'Starters',
  sortOrder: 0,
  createdAt: new Date('2026-06-16T00:00:00Z'),
  updatedAt: new Date('2026-06-16T00:00:00Z'),
  ...overrides,
})

describe('GET /restaurants/:restaurantId/categories', () => {
  it('200 returns categories sorted by sortOrder then name', async () => {
    mocked.menuItemCategory.findMany.mockResolvedValueOnce([sampleCategory()])
    const res = await authed(request(app).get('/restaurants/1/categories'), 42, 'CUSTOMER')
    expect(res.status).toBe(200)
    expect(mocked.menuItemCategory.findMany).toHaveBeenCalledWith({
      where: { restaurantId: 1 },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    })
  })
})

describe('POST /restaurants/:restaurantId/categories', () => {
  it('201 when the caller owns the restaurant', async () => {
    mocked.restaurant.findUnique.mockResolvedValueOnce({ ownerId: 42 })
    mocked.menuItemCategory.create.mockResolvedValueOnce(sampleCategory())
    const res = await authed(
      request(app).post('/restaurants/1/categories').send({ name: 'Starters' }),
      42,
      'RESTAURANT_OWNER',
    )
    expect(res.status).toBe(201)
    expect(mocked.menuItemCategory.create).toHaveBeenCalledWith({
      data: { name: 'Starters', restaurantId: 1 },
    })
  })

  it('403 when the caller does not own the restaurant', async () => {
    mocked.restaurant.findUnique.mockResolvedValueOnce({ ownerId: 99 })
    const res = await authed(
      request(app).post('/restaurants/1/categories').send({ name: 'Starters' }),
      42,
      'RESTAURANT_OWNER',
    )
    expect(res.status).toBe(403)
    expect(mocked.menuItemCategory.create).not.toHaveBeenCalled()
  })

  it('404 when the parent restaurant does not exist', async () => {
    mocked.restaurant.findUnique.mockResolvedValueOnce(null)
    const res = await authed(
      request(app).post('/restaurants/999/categories').send({ name: 'Starters' }),
      42,
      'RESTAURANT_OWNER',
    )
    expect(res.status).toBe(404)
  })

  it('400 on empty name', async () => {
    const res = await authed(
      request(app).post('/restaurants/1/categories').send({ name: '' }),
      42,
      'RESTAURANT_OWNER',
    )
    expect(res.status).toBe(400)
  })

  it('ADMIN bypasses the ownership gate', async () => {
    mocked.restaurant.findUnique.mockResolvedValueOnce({ ownerId: 99 })
    mocked.menuItemCategory.create.mockResolvedValueOnce(sampleCategory())
    const res = await authed(
      request(app).post('/restaurants/1/categories').send({ name: 'Starters' }),
      1,
      'ADMIN',
    )
    expect(res.status).toBe(201)
  })
})

describe('PATCH /restaurants/:restaurantId/categories/:id', () => {
  it('200 when owner patches their own restaurant\'s category', async () => {
    mocked.restaurant.findUnique.mockResolvedValueOnce({ ownerId: 42 })
    mocked.menuItemCategory.findUnique.mockResolvedValueOnce(sampleCategory())
    mocked.menuItemCategory.update.mockResolvedValueOnce(sampleCategory({ name: 'Appetizers' }))
    const res = await authed(
      request(app).patch('/restaurants/1/categories/10').send({ name: 'Appetizers' }),
      42,
      'RESTAURANT_OWNER',
    )
    expect(res.status).toBe(200)
    expect(res.body.name).toBe('Appetizers')
  })

  it('400 when the category does not belong to the URL\'s restaurantId', async () => {
    mocked.restaurant.findUnique.mockResolvedValueOnce({ ownerId: 42 })
    mocked.menuItemCategory.findUnique.mockResolvedValueOnce(sampleCategory({ restaurantId: 2 }))
    const res = await authed(
      request(app).patch('/restaurants/1/categories/10').send({ name: 'theft' }),
      42,
      'RESTAURANT_OWNER',
    )
    expect(res.status).toBe(400)
    expect(mocked.menuItemCategory.update).not.toHaveBeenCalled()
  })
})

describe('DELETE /restaurants/:restaurantId/categories/:id', () => {
  it('204 on owner deletion', async () => {
    mocked.restaurant.findUnique.mockResolvedValueOnce({ ownerId: 42 })
    mocked.menuItemCategory.findUnique.mockResolvedValueOnce(sampleCategory())
    mocked.menuItemCategory.delete.mockResolvedValueOnce(sampleCategory())
    const res = await authed(
      request(app).delete('/restaurants/1/categories/10'),
      42,
      'RESTAURANT_OWNER',
    )
    expect(res.status).toBe(204)
  })

  it('403 when the caller does not own the parent restaurant', async () => {
    mocked.restaurant.findUnique.mockResolvedValueOnce({ ownerId: 99 })
    const res = await authed(
      request(app).delete('/restaurants/1/categories/10'),
      42,
      'RESTAURANT_OWNER',
    )
    expect(res.status).toBe(403)
    expect(mocked.menuItemCategory.delete).not.toHaveBeenCalled()
  })
})
