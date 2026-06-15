// Phase 9 — outbox relay tests.
//
// We mock prisma (the outbox table) and the publisher (no real RabbitMQ). The
// relay is exercised by calling start/stop and inspecting what the publisher
// was asked to publish + what `update` was asked to record.

jest.mock('../src/config/db', () => ({
  prisma: {
    outboxEvent: {
      findMany: jest.fn(),
      update: jest.fn(),
    },
  },
}))

jest.mock('../src/events/publisher', () => ({
  isConnected: jest.fn(() => true),
  publishOutboxMessage: jest.fn(),
}))

import { prisma } from '../src/config/db'
import { isConnected, publishOutboxMessage } from '../src/events/publisher'
import { startOutboxRelay, stopOutboxRelay } from '../src/events/relay'

const mocked = prisma as unknown as {
  outboxEvent: { findMany: jest.Mock; update: jest.Mock }
}
const mockedIsConnected = isConnected as jest.Mock
const mockedPublish = publishOutboxMessage as jest.Mock

const flushPromises = () => new Promise((r) => setImmediate(r))

beforeEach(() => {
  mocked.outboxEvent.findMany.mockReset()
  mocked.outboxEvent.update.mockReset()
  mockedIsConnected.mockReset().mockReturnValue(true)
  mockedPublish.mockReset()
})

afterEach(async () => {
  await stopOutboxRelay()
})

const row = (id: number, eventId: string, type = 'order.created') => ({
  id,
  eventId,
  type,
  payload: { orderId: id },
  requestId: `req-${id}`,
  createdAt: new Date(),
  sentAt: null,
  attempts: 0,
  lastError: null,
})

describe('outbox relay', () => {
  it('publishes each pending row and stamps sentAt', async () => {
    mocked.outboxEvent.findMany
      .mockResolvedValueOnce([row(1, 'evt-1'), row(2, 'evt-2')])
      .mockResolvedValue([]) // no more rows after first tick
    mocked.outboxEvent.update.mockResolvedValue({})

    startOutboxRelay({ intervalMs: 10_000 }) // long interval; we only care about the initial tick
    await flushPromises()
    await flushPromises()
    await flushPromises()

    expect(mockedPublish).toHaveBeenCalledTimes(2)
    expect(mockedPublish).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ type: 'order.created', payload: { orderId: 1 } }),
      'evt-1',
      'req-1',
    )
    expect(mocked.outboxEvent.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 1 },
        data: expect.objectContaining({ sentAt: expect.any(Date) }),
      }),
    )
  })

  it('on publish failure: bumps attempts + records lastError, leaves sentAt NULL', async () => {
    mocked.outboxEvent.findMany.mockResolvedValueOnce([row(7, 'evt-7')]).mockResolvedValue([])
    mockedPublish.mockImplementationOnce(() => {
      throw new Error('broker channel backpressure — try again')
    })
    mocked.outboxEvent.update.mockResolvedValue({})

    startOutboxRelay({ intervalMs: 10_000 })
    await flushPromises()
    await flushPromises()
    await flushPromises()

    expect(mocked.outboxEvent.update).toHaveBeenCalledWith({
      where: { id: 7 },
      data: {
        attempts: { increment: 1 },
        lastError: 'broker channel backpressure — try again',
      },
    })
  })

  it('skips the tick when the broker is not connected', async () => {
    mockedIsConnected.mockReturnValue(false)

    startOutboxRelay({ intervalMs: 10_000 })
    await flushPromises()

    expect(mocked.outboxEvent.findMany).not.toHaveBeenCalled()
    expect(mockedPublish).not.toHaveBeenCalled()
  })
})
