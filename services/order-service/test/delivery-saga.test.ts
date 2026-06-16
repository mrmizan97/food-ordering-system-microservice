// Block E — the order-service side of the delivery saga.
// handleDeliveryEvent maps delivery.* events to state transitions on Order,
// reusing the same Conflict-swallowing shape as handlePaymentEvent.

jest.mock('../src/services/orders.service', () => ({
  ordersService: {
    advanceFromDeliveryEvent: jest.fn(),
    cancelFromPaymentFailure: jest.fn(),
  },
}))

import { ordersService } from '../src/services/orders.service'
import { handleDeliveryEvent } from '../src/events/handlers'
import { HttpError } from '../src/utils/http-error'

const mockedAdvance = ordersService.advanceFromDeliveryEvent as jest.Mock
const mockedCancel = ordersService.cancelFromPaymentFailure as jest.Mock

beforeEach(() => {
  mockedAdvance.mockReset()
  mockedCancel.mockReset()
})

describe('handleDeliveryEvent', () => {
  it('delivery.picked_up advances to OUT_FOR_DELIVERY', async () => {
    mockedAdvance.mockResolvedValueOnce({ id: 42, status: 'OUT_FOR_DELIVERY' })
    await handleDeliveryEvent(
      { type: 'delivery.picked_up', payload: { assignmentId: 500, orderId: 42, driverId: 1 } },
      { eventId: 'e1' },
    )
    expect(mockedAdvance).toHaveBeenCalledWith(42, 'OUT_FOR_DELIVERY', 'delivery.picked_up', 'e1')
  })

  it('delivery.delivered advances to DELIVERED', async () => {
    mockedAdvance.mockResolvedValueOnce({ id: 42, status: 'DELIVERED' })
    await handleDeliveryEvent(
      { type: 'delivery.delivered', payload: { assignmentId: 500, orderId: 42, driverId: 1 } },
      { eventId: 'e2' },
    )
    expect(mockedAdvance).toHaveBeenCalledWith(42, 'DELIVERED', 'delivery.delivered', 'e2')
  })

  it('delivery.unassigned cancels the order via the same path as payment.failed', async () => {
    mockedCancel.mockResolvedValueOnce({ id: 42, status: 'CANCELLED' })
    await handleDeliveryEvent(
      { type: 'delivery.unassigned', payload: { orderId: 42, reason: 'all drivers declined' } },
      { eventId: 'e3' },
    )
    expect(mockedCancel).toHaveBeenCalledWith(42, 'e3')
  })

  it('swallows 409 (illegal transition) so the consumer can ack — saga idempotency', async () => {
    mockedAdvance.mockRejectedValueOnce(new HttpError(409, 'cannot transition order from DELIVERED to OUT_FOR_DELIVERY'))
    await expect(
      handleDeliveryEvent(
        { type: 'delivery.picked_up', payload: { assignmentId: 500, orderId: 42, driverId: 1 } },
        { eventId: 'dup' },
      ),
    ).resolves.toBeUndefined()
  })

  it('swallows 404 (order vanished) — log and move on', async () => {
    mockedAdvance.mockRejectedValueOnce(new HttpError(404, 'order not found'))
    await expect(
      handleDeliveryEvent(
        { type: 'delivery.delivered', payload: { assignmentId: 500, orderId: 999, driverId: 1 } },
        { eventId: 'e4' },
      ),
    ).resolves.toBeUndefined()
  })

  it('rethrows unexpected errors so the consumer nacks (e.g. DB down)', async () => {
    mockedAdvance.mockRejectedValueOnce(new Error('connection refused'))
    await expect(
      handleDeliveryEvent(
        { type: 'delivery.picked_up', payload: { assignmentId: 500, orderId: 42, driverId: 1 } },
        { eventId: 'e5' },
      ),
    ).rejects.toThrow('connection refused')
  })
})
