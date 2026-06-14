// Phase 3 — unit tests for the payment-service event handler.
//
// We mock prisma (no DB) and the publisher (no broker). The `random` injection lets us
// force the success/failure path deterministically — no flaky 80/20 coin flips in CI.

jest.mock('../src/config/db', () => ({
  prisma: {
    payment: {
      create: jest.fn(),
      update: jest.fn(),
    },
  },
}))

jest.mock('../src/events/publisher', () => ({
  publish: jest.fn(),
}))

import { prisma } from '../src/config/db'
import { publish } from '../src/events/publisher'
import { makeOrderCreatedHandler } from '../src/events/handlers'

const mocked = prisma as unknown as {
  payment: { create: jest.Mock; update: jest.Mock }
}
const mockedPublish = publish as jest.Mock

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

describe('makeOrderCreatedHandler', () => {
  it('on order.created with random < FAILURE_RATE → marks payment FAILED + publishes payment.failed', async () => {
    mocked.payment.create.mockResolvedValueOnce(samplePayment)
    mocked.payment.update.mockResolvedValueOnce({ ...samplePayment, status: 'FAILED' })
    const handler = makeOrderCreatedHandler({ random: () => 0.0 }) // forces failure

    await handler(orderCreated)

    expect(mocked.payment.create).toHaveBeenCalledWith({
      data: { orderId: 42, amountCents: 2598, provider: 'fake' },
    })
    expect(mocked.payment.update).toHaveBeenCalledWith({
      where: { id: 99 },
      data: { status: 'FAILED' },
    })
    expect(mockedPublish).toHaveBeenCalledWith(
      {
        type: 'payment.failed',
        payload: {
          paymentId: 99,
          orderId: 42,
          amountCents: 2598,
          reason: 'fake-provider declined',
        },
      },
      undefined, // requestId — not supplied by this test
    )
  })

  it('on order.created with random >= FAILURE_RATE → marks payment SUCCEEDED + publishes payment.succeeded', async () => {
    mocked.payment.create.mockResolvedValueOnce(samplePayment)
    mocked.payment.update.mockResolvedValueOnce({ ...samplePayment, status: 'SUCCEEDED' })
    const handler = makeOrderCreatedHandler({ random: () => 0.99 }) // forces success

    await handler(orderCreated)

    expect(mocked.payment.update).toHaveBeenCalledWith({
      where: { id: 99 },
      data: { status: 'SUCCEEDED' },
    })
    expect(mockedPublish).toHaveBeenCalledWith(
      {
        type: 'payment.succeeded',
        payload: { paymentId: 99, orderId: 42, amountCents: 2598 },
      },
      undefined,
    )
  })

  it('ignores events that are not order.created (defensive — queue binding should already filter)', async () => {
    const handler = makeOrderCreatedHandler({ random: () => 0.5 })
    await handler({
      type: 'payment.succeeded',
      payload: { paymentId: 1, orderId: 2, amountCents: 3 },
    })
    expect(mocked.payment.create).not.toHaveBeenCalled()
    expect(mockedPublish).not.toHaveBeenCalled()
  })

  it('propagates DB errors so the consumer can nack (poison message handling)', async () => {
    mocked.payment.create.mockRejectedValueOnce(new Error('db down'))
    const handler = makeOrderCreatedHandler({ random: () => 0.5 })

    await expect(handler(orderCreated)).rejects.toThrow('db down')
    expect(mockedPublish).not.toHaveBeenCalled()
  })
})
