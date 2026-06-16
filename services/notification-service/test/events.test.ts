// Phase 3 — unit tests for the notification-service event handler.
// Mocks prisma so no DB is touched. Drives one event at a time through `handleEvent`
// and checks the right Notification row would be written.

// Phase 9 — handler now wraps everything in a Prisma tx (ProcessedEvent dedup
// + Notification create). Mock $transaction to invoke the cb with our client.
jest.mock('../src/config/db', () => {
  const prisma: Record<string, unknown> = {
    notification: { create: jest.fn() },
    processedEvent: { create: jest.fn() },
  }
  prisma.$transaction = jest.fn((cb: (tx: unknown) => Promise<unknown>) => cb(prisma))
  return { prisma }
})

import { prisma } from '../src/config/db'
import { handleEvent } from '../src/events/handlers'

const mocked = prisma as unknown as {
  notification: { create: jest.Mock }
  processedEvent: { create: jest.Mock }
  $transaction: jest.Mock
}

describe('handleEvent (notification consumer handler)', () => {
  it('on order.created → writes a Notification with the customer email as recipient', async () => {
    mocked.notification.create.mockResolvedValueOnce({})
    await handleEvent({
      type: 'order.created',
      payload: {
        orderId: 42,
        customerId: 1,
        restaurantId: 10,
        totalCents: 2598,
        recipient: 'mizan@test.com',
      },
    })
    expect(mocked.notification.create).toHaveBeenCalledWith({
      data: {
        type: 'order.created',
        customerId: 1,
        recipient: 'mizan@test.com',
        payload: {
          orderId: 42,
          customerId: 1,
          restaurantId: 10,
          totalCents: 2598,
          recipient: 'mizan@test.com',
        },
      },
    })
  })

  it('on payment.succeeded → recipient falls back to order:<orderId>; customerId stays null (system-scoped)', async () => {
    mocked.notification.create.mockResolvedValueOnce({})
    await handleEvent({
      type: 'payment.succeeded',
      payload: { paymentId: 99, orderId: 42, amountCents: 2598 },
    })
    expect(mocked.notification.create).toHaveBeenCalledWith({
      data: {
        type: 'payment.succeeded',
        customerId: null,
        recipient: 'order:42',
        payload: { paymentId: 99, orderId: 42, amountCents: 2598 },
      },
    })
  })

  it('on payment.failed → same fallback recipient; customerId null (payment events do not address a customer)', async () => {
    mocked.notification.create.mockResolvedValueOnce({})
    await handleEvent({
      type: 'payment.failed',
      payload: { paymentId: 99, orderId: 42, amountCents: 2598, reason: 'declined' },
    })
    expect(mocked.notification.create).toHaveBeenCalledWith({
      data: {
        type: 'payment.failed',
        customerId: null,
        recipient: 'order:42',
        payload: { paymentId: 99, orderId: 42, amountCents: 2598, reason: 'declined' },
      },
    })
  })

  it('on order.confirmed → recipient is the restaurant; customerId carried from the event so the customer sees the row', async () => {
    mocked.notification.create.mockResolvedValueOnce({})
    await handleEvent({
      type: 'order.confirmed',
      payload: { orderId: 42, restaurantId: 10, customerId: 1 },
    })
    expect(mocked.notification.create).toHaveBeenCalledWith({
      data: {
        type: 'order.confirmed',
        customerId: 1,
        recipient: 'restaurant:10',
        payload: { orderId: 42, restaurantId: 10, customerId: 1 },
      },
    })
  })

  it('propagates DB errors so the consumer can nack', async () => {
    mocked.notification.create.mockRejectedValueOnce(new Error('db down'))
    await expect(
      handleEvent({
        type: 'order.created',
        payload: {
          orderId: 1,
          customerId: 1,
          restaurantId: 1,
          totalCents: 100,
          recipient: 'x@y.z',
        },
      }),
    ).rejects.toThrow('db down')
  })
})
