// Block G — order.rated consumer for restaurant-service.
//
// The consumer wraps every event in a $transaction: ProcessedEvent insert first
// (dedup), then the rating-aggregate UPDATE. These tests exercise the handler
// directly with a mocked prisma — they don't spin up RabbitMQ.

import type { ConsumeContext } from '../src/events/consumer'

jest.mock('../src/config/db', () => {
  const prisma: Record<string, unknown> = {
    restaurant: { findUnique: jest.fn(), update: jest.fn() },
    processedEvent: { create: jest.fn() },
  }
  prisma.$transaction = jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma))
  return { prisma }
})

import { handleEvent } from '../src/events/handlers'
import { prisma } from '../src/config/db'

const mocked = prisma as unknown as {
  restaurant: { findUnique: jest.Mock; update: jest.Mock }
  processedEvent: { create: jest.Mock }
}

const event = (overrides: Record<string, unknown> = {}) =>
  ({
    type: 'order.rated' as const,
    payload: {
      orderId: 50,
      restaurantId: 99,
      driverId: null,
      restaurantRating: 5,
      driverRating: null,
      ...overrides,
    },
  })

afterEach(() => {
  jest.clearAllMocks()
})

describe('order.rated handler', () => {
  it('first rating: rating becomes the value itself; sum/count = (5, 1)', async () => {
    mocked.processedEvent.create.mockResolvedValueOnce({ eventId: 'e1', type: 'order.rated' })
    mocked.restaurant.findUnique.mockResolvedValueOnce({ ratingSum: 0, ratingCount: 0 })
    mocked.restaurant.update.mockResolvedValueOnce({})

    await handleEvent(event(), { eventId: 'e1' } as ConsumeContext)

    expect(mocked.restaurant.update).toHaveBeenCalledWith({
      where: { id: 99 },
      data: { ratingSum: 5, ratingCount: 1, rating: 5 },
    })
  })

  it('second rating: rating averages correctly; sum/count = (9, 2)', async () => {
    mocked.processedEvent.create.mockResolvedValueOnce({ eventId: 'e2', type: 'order.rated' })
    mocked.restaurant.findUnique.mockResolvedValueOnce({ ratingSum: 5, ratingCount: 1 })
    mocked.restaurant.update.mockResolvedValueOnce({})

    await handleEvent(event({ restaurantRating: 4 }), { eventId: 'e2' } as ConsumeContext)

    expect(mocked.restaurant.update).toHaveBeenCalledWith({
      where: { id: 99 },
      data: { ratingSum: 9, ratingCount: 2, rating: 4.5 },
    })
  })

  it('duplicate eventId is a noop — dedup short-circuits before the recompute', async () => {
    // simulate ProcessedEvent unique-violation
    mocked.processedEvent.create.mockRejectedValueOnce(new Error('unique violation'))

    await handleEvent(event(), { eventId: 'dup' } as ConsumeContext)

    expect(mocked.restaurant.findUnique).not.toHaveBeenCalled()
    expect(mocked.restaurant.update).not.toHaveBeenCalled()
  })

  it('unknown restaurantId: logged + skipped, never throws', async () => {
    mocked.processedEvent.create.mockResolvedValueOnce({ eventId: 'e3', type: 'order.rated' })
    mocked.restaurant.findUnique.mockResolvedValueOnce(null)

    await handleEvent(event({ restaurantId: 999 }), { eventId: 'e3' } as ConsumeContext)

    expect(mocked.restaurant.update).not.toHaveBeenCalled()
  })

  it('event without an eventId still recomputes (no dedup is possible)', async () => {
    mocked.restaurant.findUnique.mockResolvedValueOnce({ ratingSum: 0, ratingCount: 0 })
    mocked.restaurant.update.mockResolvedValueOnce({})

    await handleEvent(event(), {} as ConsumeContext)

    expect(mocked.processedEvent.create).not.toHaveBeenCalled()
    expect(mocked.restaurant.update).toHaveBeenCalled()
  })
})
