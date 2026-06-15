// Phase 3 — unit tests for the payment-service event handler.
//
// We mock prisma (no DB) and the publisher (no broker). The `random` injection lets us
// force the success/failure path deterministically — no flaky 80/20 coin flips in CI.

// Phase 9 — handler now runs everything (ProcessedEvent insert, Payment write,
// outbox enqueue) inside a Prisma transaction. We mock $transaction to invoke
// the callback with the mocked client so per-op asserts still work.
jest.mock('../src/config/db', () => {
  // explicit type annotation: prisma references itself in $transaction's mock impl
  // so TS needs the hint to break the recursive inference.
  const prisma: Record<string, unknown> = {
    payment: {
      create: jest.fn(),
      update: jest.fn(),
    },
    processedEvent: { create: jest.fn() },
    outboxEvent: { create: jest.fn() },
  }
  prisma.$transaction = jest.fn((cb: (tx: unknown) => Promise<unknown>) => cb(prisma))
  return { prisma }
})

jest.mock('../src/events/outbox', () => ({
  enqueueOutbox: jest.fn().mockResolvedValue('test-event-id'),
}))

import { prisma } from '../src/config/db'
import { enqueueOutbox } from '../src/events/outbox'
import { makeOrderCreatedHandler } from '../src/events/handlers'

const mocked = prisma as unknown as {
  payment: { create: jest.Mock; update: jest.Mock }
  processedEvent: { create: jest.Mock }
  $transaction: jest.Mock
}
const mockedEnqueue = enqueueOutbox as jest.Mock

const orderCreated = {
  type: 'order.created' as const,
  payload: {
    orderId: 42,
    customerId: 1,
    restaurantId: 10,
    totalCents: 2598,
    recipient: 'mizan@test.com',
  },
}

const samplePayment = {
  id: 99,
  orderId: 42,
  amountCents: 2598,
  status: 'PENDING',
  provider: 'fake',
  createdAt: new Date(),
  updatedAt: new Date(),
}

beforeEach(() => {
  mocked.payment.create.mockReset()
  mocked.payment.update.mockReset()
  mocked.processedEvent.create.mockReset()
  mocked.$transaction.mockClear()
  mockedEnqueue.mockClear()
})

describe('makeOrderCreatedHandler', () => {
  it('on order.created with random < FAILURE_RATE → marks payment FAILED + enqueues payment.failed', async () => {
    mocked.payment.create.mockResolvedValueOnce(samplePayment)
    mocked.payment.update.mockResolvedValueOnce({ ...samplePayment, status: 'FAILED' })
    const handler = makeOrderCreatedHandler({ random: () => 0.0 }) // forces failure

    await handler(orderCreated, { eventId: 'evt-1', requestId: 'req-1' })

    expect(mocked.processedEvent.create).toHaveBeenCalledWith({
      data: { eventId: 'evt-1', type: 'order.created' },
    })
    expect(mocked.payment.create).toHaveBeenCalledWith({
      data: { orderId: 42, amountCents: 2598, provider: 'fake' },
    })
    expect(mocked.payment.update).toHaveBeenCalledWith({
      where: { id: 99 },
      data: { status: 'FAILED' },
    })
    expect(mockedEnqueue).toHaveBeenCalledWith(
      expect.anything(), // tx client
      {
        type: 'payment.failed',
        payload: {
          paymentId: 99,
          orderId: 42,
          amountCents: 2598,
          reason: 'fake-provider declined',
        },
      },
      'req-1',
    )
  })

  it('on order.created with random >= FAILURE_RATE → marks payment SUCCEEDED + enqueues payment.succeeded', async () => {
    mocked.payment.create.mockResolvedValueOnce(samplePayment)
    mocked.payment.update.mockResolvedValueOnce({ ...samplePayment, status: 'SUCCEEDED' })
    const handler = makeOrderCreatedHandler({ random: () => 0.99 }) // forces success

    await handler(orderCreated, { eventId: 'evt-2' })

    expect(mocked.payment.update).toHaveBeenCalledWith({
      where: { id: 99 },
      data: { status: 'SUCCEEDED' },
    })
    expect(mockedEnqueue).toHaveBeenCalledWith(
      expect.anything(),
      {
        type: 'payment.succeeded',
        payload: { paymentId: 99, orderId: 42, amountCents: 2598 },
      },
      undefined,
    )
  })

  it('idempotent — duplicate eventId hits the ProcessedEvent unique key and the handler bails without charging', async () => {
    // simulate a unique-violation on the dedup insert (the eventId was already recorded)
    mocked.processedEvent.create.mockRejectedValueOnce(new Error('unique constraint'))
    const handler = makeOrderCreatedHandler({ random: () => 0.99 })

    await handler(orderCreated, { eventId: 'evt-dup' })

    expect(mocked.processedEvent.create).toHaveBeenCalledTimes(1)
    expect(mocked.payment.create).not.toHaveBeenCalled()
    expect(mockedEnqueue).not.toHaveBeenCalled()
  })

  it('ignores events that are not order.created (defensive — queue binding should already filter)', async () => {
    const handler = makeOrderCreatedHandler({ random: () => 0.5 })
    await handler(
      {
        type: 'payment.succeeded',
        payload: { paymentId: 1, orderId: 2, amountCents: 3 },
      },
      {},
    )
    expect(mocked.payment.create).not.toHaveBeenCalled()
    expect(mockedEnqueue).not.toHaveBeenCalled()
  })

  it('propagates DB errors so the consumer can nack (poison message handling)', async () => {
    mocked.payment.create.mockRejectedValueOnce(new Error('db down'))
    const handler = makeOrderCreatedHandler({ random: () => 0.5 })

    await expect(handler(orderCreated, {})).rejects.toThrow('db down')
    expect(mockedEnqueue).not.toHaveBeenCalled()
  })
})
