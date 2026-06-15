// Phase 4 — unit tests for the saga handler. Phase 9 — refactored after the saga
// moved its writes into transactional methods (confirmAndAnnounce, cancelFromPaymentFailure).
//
// We mock the orders service (the saga handler's collaborator). The handler is
// exercised directly, no HTTP layer needed. Tests the architecture's §6 promise:
// payment.succeeded → CONFIRMED + enqueue order.confirmed in the outbox; payment.failed
// → CANCELLED (the compensation). Both via single-DB-tx idempotent methods.

jest.mock('../src/services/orders.service', () => ({
  ordersService: {
    confirmAndAnnounce: jest.fn(),
    cancelFromPaymentFailure: jest.fn(),
  },
}))

import { ordersService } from '../src/services/orders.service'
import { handlePaymentEvent } from '../src/events/handlers'
import { HttpError } from '../src/utils/http-error'

const mockedConfirm = ordersService.confirmAndAnnounce as jest.Mock
const mockedCancel = ordersService.cancelFromPaymentFailure as jest.Mock

const confirmedOrder = {
  id: 42,
  customerId: 1,
  restaurantId: 10,
  status: 'CONFIRMED' as const,
  totalCents: 2598,
  createdAt: new Date(),
  updatedAt: new Date(),
  items: [],
}

const cancelledOrder = { ...confirmedOrder, status: 'CANCELLED' as const }

beforeEach(() => {
  mockedConfirm.mockReset()
  mockedCancel.mockReset()
})

describe('handlePaymentEvent — saga', () => {
  it('payment.succeeded → confirmAndAnnounce called with orderId + eventId + requestId', async () => {
    mockedConfirm.mockResolvedValueOnce(confirmedOrder)

    await handlePaymentEvent(
      {
        type: 'payment.succeeded',
        payload: { paymentId: 99, orderId: 42, amountCents: 2598 },
      },
      { eventId: 'evt-1', requestId: 'req-1' },
    )

    expect(mockedConfirm).toHaveBeenCalledWith(42, 'evt-1', 'req-1')
    expect(mockedCancel).not.toHaveBeenCalled()
  })

  it('payment.failed → cancelFromPaymentFailure called with orderId + eventId', async () => {
    mockedCancel.mockResolvedValueOnce(cancelledOrder)

    await handlePaymentEvent(
      {
        type: 'payment.failed',
        payload: { paymentId: 99, orderId: 42, amountCents: 2598, reason: 'declined' },
      },
      { eventId: 'evt-2' },
    )

    expect(mockedCancel).toHaveBeenCalledWith(42, 'evt-2')
    expect(mockedConfirm).not.toHaveBeenCalled()
  })

  it('payment.succeeded is idempotent — duplicate redelivery is a noop returned by confirmAndAnnounce', async () => {
    // service returns null when eventId already in ProcessedEvent or order already CONFIRMED
    mockedConfirm.mockResolvedValueOnce(null)

    await expect(
      handlePaymentEvent(
        {
          type: 'payment.succeeded',
          payload: { paymentId: 99, orderId: 42, amountCents: 2598 },
        },
        { eventId: 'evt-dup' },
      ),
    ).resolves.toBeUndefined()
    expect(mockedConfirm).toHaveBeenCalledTimes(1)
  })

  it('payment.succeeded swallows Conflict (order already terminal — saga winning a race)', async () => {
    mockedConfirm.mockRejectedValueOnce(
      new HttpError(409, 'cannot transition order from CANCELLED to CONFIRMED'),
    )

    await expect(
      handlePaymentEvent(
        {
          type: 'payment.succeeded',
          payload: { paymentId: 99, orderId: 42, amountCents: 2598 },
        },
        {},
      ),
    ).resolves.toBeUndefined()
  })

  it('payment.failed swallows NotFound (order was deleted)', async () => {
    mockedCancel.mockRejectedValueOnce(new HttpError(404, 'order not found'))

    await expect(
      handlePaymentEvent(
        {
          type: 'payment.failed',
          payload: { paymentId: 99, orderId: 42, amountCents: 2598, reason: 'x' },
        },
        {},
      ),
    ).resolves.toBeUndefined()
  })

  it('propagates unexpected (non-HttpError) failures so the consumer can nack', async () => {
    mockedConfirm.mockRejectedValueOnce(new Error('db down'))

    await expect(
      handlePaymentEvent(
        {
          type: 'payment.succeeded',
          payload: { paymentId: 99, orderId: 42, amountCents: 2598 },
        },
        {},
      ),
    ).rejects.toThrow('db down')
  })

  it('ignores events it did not bind to (defensive)', async () => {
    await handlePaymentEvent(
      {
        type: 'order.created',
        payload: { orderId: 1, customerId: 1, restaurantId: 1, totalCents: 1, recipient: 'x' },
      },
      {},
    )
    expect(mockedConfirm).not.toHaveBeenCalled()
    expect(mockedCancel).not.toHaveBeenCalled()
  })
})
