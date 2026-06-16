// Block C — cart CRUD + checkout. Prisma + upstream clients mocked.
//
// Cart-checkout is the most interesting case: it has to read the cart from
// the DB, price items from restaurant-service, then write the Order + stamp
// convertedAt + enqueue the outbox in one tx. The $transaction passthrough
// mock means asserting any of those operations is enough to know the chain
// ran end-to-end.

import request from 'supertest'
import type { Test as SupertestTest } from 'supertest'

type Role = 'CUSTOMER' | 'RESTAURANT_OWNER' | 'DELIVERY_AGENT' | 'ADMIN'
const authed = (req: SupertestTest, id = 7, role: Role = 'CUSTOMER') =>
  req.set('x-user-id', String(id)).set('x-user-role', role)

jest.mock('../src/config/db', () => {
  const prisma: Record<string, unknown> = {
    cart: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    cartItem: {
      upsert: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    order: { create: jest.fn() },
    outboxEvent: { create: jest.fn() },
    $queryRaw: jest.fn(),
    $disconnect: jest.fn(),
  }
  prisma.$transaction = jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma))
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
  enqueueOutbox: jest.fn().mockResolvedValue('test-cart-event-id'),
}))

import { createApp } from '../src/app'
import { prisma } from '../src/config/db'
import { userServiceClient } from '../src/clients/user-service.client'
import { restaurantServiceClient } from '../src/clients/restaurant-service.client'
import { enqueueOutbox } from '../src/events/outbox'

const app = createApp()
const mocked = prisma as unknown as {
  cart: {
    findFirst: jest.Mock
    findUnique: jest.Mock
    create: jest.Mock
    update: jest.Mock
    delete: jest.Mock
  }
  cartItem: { upsert: jest.Mock; findUnique: jest.Mock; update: jest.Mock; delete: jest.Mock }
  order: { create: jest.Mock }
}
const mockedUser = userServiceClient as unknown as { getUser: jest.Mock }
const mockedRestaurant = restaurantServiceClient as unknown as {
  getRestaurant: jest.Mock
  getMenuItem: jest.Mock
}
const mockedEnqueue = enqueueOutbox as jest.Mock

const sampleCart = (overrides: Record<string, unknown> = {}) => ({
  id: 1,
  customerId: 7,
  restaurantId: 99,
  items: [{ id: 10, cartId: 1, menuItemId: 5, quantity: 2 }],
  convertedAt: null,
  createdAt: new Date('2026-06-16T00:00:00Z'),
  updatedAt: new Date('2026-06-16T00:00:00Z'),
  ...overrides,
})

afterEach(() => {
  jest.clearAllMocks()
})

describe('GET /cart', () => {
  it('200 returns the active cart when one exists', async () => {
    mocked.cart.findFirst.mockResolvedValueOnce(sampleCart())
    const res = await authed(request(app).get('/cart'))
    expect(res.status).toBe(200)
    expect(res.body.restaurantId).toBe(99)
    expect(res.body.items).toHaveLength(1)
  })

  it('200 returns an empty envelope when no active cart exists', async () => {
    mocked.cart.findFirst.mockResolvedValueOnce(null)
    const res = await authed(request(app).get('/cart'))
    expect(res.status).toBe(200)
    expect(res.body.items).toEqual([])
    expect(res.body.customerId).toBe(7)
  })

  it('401 without identity headers', async () => {
    const res = await request(app).get('/cart')
    expect(res.status).toBe(401)
  })
})

describe('POST /cart/items', () => {
  it('201 creates a new cart on first add', async () => {
    mocked.cart.findFirst.mockResolvedValueOnce(null)
    mocked.cart.create.mockResolvedValueOnce(sampleCart({ items: [] }))
    mocked.cartItem.upsert.mockResolvedValueOnce({})
    mocked.cart.findUnique.mockResolvedValueOnce(sampleCart())

    const res = await authed(
      request(app).post('/cart/items').send({
        restaurantId: 99,
        menuItemId: 5,
        quantity: 2,
      }),
    )
    expect(res.status).toBe(201)
    expect(mocked.cart.create).toHaveBeenCalledWith({
      data: { customerId: 7, restaurantId: 99 },
      include: { items: true },
    })
    expect(mocked.cartItem.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { cartId_menuItemId: { cartId: 1, menuItemId: 5 } },
        create: { cartId: 1, menuItemId: 5, quantity: 2 },
        update: { quantity: { increment: 2 } },
      }),
    )
  })

  it('201 bumps quantity (upsert update branch) on second add of same menuItem', async () => {
    mocked.cart.findFirst.mockResolvedValueOnce(sampleCart())
    mocked.cartItem.upsert.mockResolvedValueOnce({})
    mocked.cart.findUnique.mockResolvedValueOnce(sampleCart())

    const res = await authed(
      request(app).post('/cart/items').send({
        restaurantId: 99,
        menuItemId: 5,
        quantity: 3,
      }),
    )
    expect(res.status).toBe(201)
    expect(mocked.cart.create).not.toHaveBeenCalled()
    expect(mocked.cartItem.upsert).toHaveBeenCalled()
  })

  it('409 when adding from a different restaurant without force', async () => {
    mocked.cart.findFirst.mockResolvedValueOnce(sampleCart({ restaurantId: 99 }))
    const res = await authed(
      request(app).post('/cart/items').send({
        restaurantId: 100,
        menuItemId: 5,
        quantity: 2,
      }),
    )
    expect(res.status).toBe(409)
    expect(mocked.cart.delete).not.toHaveBeenCalled()
    expect(mocked.cart.create).not.toHaveBeenCalled()
  })

  it('?force=true clears the existing cart and creates a fresh one', async () => {
    mocked.cart.findFirst.mockResolvedValueOnce(sampleCart({ restaurantId: 99 }))
    mocked.cart.delete.mockResolvedValueOnce({})
    mocked.cart.create.mockResolvedValueOnce(sampleCart({ id: 2, restaurantId: 100, items: [] }))
    mocked.cartItem.upsert.mockResolvedValueOnce({})
    mocked.cart.findUnique.mockResolvedValueOnce(sampleCart({ id: 2, restaurantId: 100 }))

    const res = await authed(
      request(app)
        .post('/cart/items')
        .query({ force: 'true' })
        .send({ restaurantId: 100, menuItemId: 5, quantity: 1 }),
    )
    expect(res.status).toBe(201)
    expect(mocked.cart.delete).toHaveBeenCalledWith({ where: { id: 1 } })
    expect(mocked.cart.create).toHaveBeenCalled()
  })

  it('400 on negative quantity', async () => {
    const res = await authed(
      request(app).post('/cart/items').send({
        restaurantId: 99,
        menuItemId: 5,
        quantity: -1,
      }),
    )
    expect(res.status).toBe(400)
  })

  it('403 when the caller is not a CUSTOMER', async () => {
    const res = await authed(
      request(app).post('/cart/items').send({
        restaurantId: 99,
        menuItemId: 5,
        quantity: 1,
      }),
      42,
      'RESTAURANT_OWNER',
    )
    expect(res.status).toBe(403)
  })
})

describe('PATCH /cart/items/:id', () => {
  it('200 updates quantity', async () => {
    mocked.cartItem.findUnique.mockResolvedValueOnce({
      id: 10,
      cartId: 1,
      cart: { id: 1, customerId: 7, convertedAt: null },
    })
    mocked.cartItem.update.mockResolvedValueOnce({})
    mocked.cart.findUnique.mockResolvedValueOnce(sampleCart())
    const res = await authed(
      request(app).patch('/cart/items/10').send({ quantity: 5 }),
    )
    expect(res.status).toBe(200)
    expect(mocked.cartItem.update).toHaveBeenCalledWith({ where: { id: 10 }, data: { quantity: 5 } })
  })

  it('PATCH quantity=0 deletes the item', async () => {
    mocked.cartItem.findUnique.mockResolvedValueOnce({
      id: 10,
      cartId: 1,
      cart: { id: 1, customerId: 7, convertedAt: null },
    })
    mocked.cartItem.delete.mockResolvedValueOnce({})
    mocked.cart.findUnique.mockResolvedValueOnce(sampleCart({ items: [] }))
    const res = await authed(
      request(app).patch('/cart/items/10').send({ quantity: 0 }),
    )
    expect(res.status).toBe(200)
    expect(mocked.cartItem.delete).toHaveBeenCalledWith({ where: { id: 10 } })
  })

  it('404 when the item belongs to another customer\'s cart', async () => {
    mocked.cartItem.findUnique.mockResolvedValueOnce({
      id: 10,
      cartId: 1,
      cart: { id: 1, customerId: 99, convertedAt: null },
    })
    const res = await authed(
      request(app).patch('/cart/items/10').send({ quantity: 5 }),
    )
    expect(res.status).toBe(404)
  })

  it('404 when the cart has already been converted', async () => {
    mocked.cartItem.findUnique.mockResolvedValueOnce({
      id: 10,
      cartId: 1,
      cart: { id: 1, customerId: 7, convertedAt: new Date() },
    })
    const res = await authed(
      request(app).patch('/cart/items/10').send({ quantity: 5 }),
    )
    expect(res.status).toBe(404)
  })
})

describe('DELETE /cart', () => {
  it('204 clears the active cart', async () => {
    mocked.cart.findFirst.mockResolvedValueOnce(sampleCart())
    mocked.cart.delete.mockResolvedValueOnce({})
    const res = await authed(request(app).delete('/cart'))
    expect(res.status).toBe(204)
    expect(mocked.cart.delete).toHaveBeenCalledWith({ where: { id: 1 } })
  })
})

describe('POST /cart/checkout', () => {
  const validCustomer = {
    id: 7,
    role: 'CUSTOMER',
    name: 'Mizan',
    email: 'mizan@test.com',
  }
  const openRestaurant = { id: 99, isOpen: true, ownerId: 42, name: 'Pizza Place', address: '1 main' }
  const menuItem = (overrides: Record<string, unknown> = {}) => ({
    id: 5,
    restaurantId: 99,
    name: 'Margherita',
    priceCents: 1200,
    isAvailable: true,
    ...overrides,
  })

  it('201 converts the cart into an order in one tx (cart stamped convertedAt, order created, outbox enqueued)', async () => {
    // peek
    mocked.cart.findFirst.mockResolvedValueOnce(sampleCart())
    // upstream + pricing
    mockedUser.getUser.mockResolvedValueOnce(validCustomer)
    mockedRestaurant.getRestaurant.mockResolvedValueOnce(openRestaurant)
    mockedRestaurant.getMenuItem.mockResolvedValueOnce(menuItem())
    // inside tx: re-read cart, create order, stamp convertedAt
    mocked.cart.findUnique.mockResolvedValueOnce(sampleCart())
    mocked.order.create.mockResolvedValueOnce({
      id: 200,
      customerId: 7,
      restaurantId: 99,
      totalCents: 2400,
      items: [{ menuItemId: 5, quantity: 2 }],
    })
    mocked.cart.update.mockResolvedValueOnce({ ...sampleCart(), convertedAt: new Date() })

    const res = await authed(
      request(app).post('/cart/checkout').send({ addressId: 17 }),
    )

    expect(res.status).toBe(201)
    expect(mocked.order.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          customerId: 7,
          restaurantId: 99,
          status: 'AWAITING_PAYMENT',
          totalCents: 2400,
        }),
      }),
    )
    expect(mocked.cart.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { convertedAt: expect.any(Date) },
    })
    expect(mockedEnqueue).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ type: 'order.created' }),
      expect.any(String),
    )
  })

  it('404 when there is no active cart', async () => {
    mockedUser.getUser.mockResolvedValueOnce(validCustomer)
    mocked.cart.findFirst.mockResolvedValueOnce(null)
    const res = await authed(
      request(app).post('/cart/checkout').send({ addressId: 17 }),
    )
    expect(res.status).toBe(404)
    expect(mocked.order.create).not.toHaveBeenCalled()
  })

  it('400 on an empty cart', async () => {
    mockedUser.getUser.mockResolvedValueOnce(validCustomer)
    mocked.cart.findFirst.mockResolvedValueOnce(sampleCart({ items: [] }))
    const res = await authed(
      request(app).post('/cart/checkout').send({ addressId: 17 }),
    )
    expect(res.status).toBe(400)
    expect(mocked.order.create).not.toHaveBeenCalled()
  })

  it('409 when the restaurant is closed', async () => {
    mockedUser.getUser.mockResolvedValueOnce(validCustomer)
    mocked.cart.findFirst.mockResolvedValueOnce(sampleCart())
    mockedRestaurant.getRestaurant.mockResolvedValueOnce({ ...openRestaurant, isOpen: false })
    const res = await authed(
      request(app).post('/cart/checkout').send({ addressId: 17 }),
    )
    expect(res.status).toBe(409)
    expect(mocked.order.create).not.toHaveBeenCalled()
  })

  it('409 when the cart was converted concurrently between peek and tx', async () => {
    mockedUser.getUser.mockResolvedValueOnce(validCustomer)
    mocked.cart.findFirst.mockResolvedValueOnce(sampleCart())
    mockedRestaurant.getRestaurant.mockResolvedValueOnce(openRestaurant)
    mockedRestaurant.getMenuItem.mockResolvedValueOnce(menuItem())
    // simulate concurrent conversion — inside-tx re-read sees convertedAt set
    mocked.cart.findUnique.mockResolvedValueOnce({
      ...sampleCart(),
      convertedAt: new Date(),
    })

    const res = await authed(
      request(app).post('/cart/checkout').send({ addressId: 17 }),
    )
    expect(res.status).toBe(409)
    expect(mocked.order.create).not.toHaveBeenCalled()
  })

  it('400 if the menu item belongs to a different restaurant', async () => {
    mockedUser.getUser.mockResolvedValueOnce(validCustomer)
    mocked.cart.findFirst.mockResolvedValueOnce(sampleCart())
    mockedRestaurant.getRestaurant.mockResolvedValueOnce(openRestaurant)
    mockedRestaurant.getMenuItem.mockResolvedValueOnce(menuItem({ restaurantId: 100 }))
    const res = await authed(
      request(app).post('/cart/checkout').send({ addressId: 17 }),
    )
    expect(res.status).toBe(400)
    expect(mocked.order.create).not.toHaveBeenCalled()
  })
})
