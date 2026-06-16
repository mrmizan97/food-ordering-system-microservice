// assignmentsService — Haversine-driven nearest-driver pick + transactional outbox.

jest.mock('../src/config/db', () => {
  const prisma: Record<string, unknown> = {
    assignment: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn() },
    driver: { findMany: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    outboxEvent: { create: jest.fn() },
    processedEvent: { create: jest.fn() },
  }
  prisma.$transaction = jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma))
  return { prisma }
})

jest.mock('../src/clients/restaurant-service.client', () => ({
  restaurantServiceClient: { getRestaurant: jest.fn() },
}))

jest.mock('../src/events/outbox', () => ({
  enqueueOutbox: jest.fn().mockResolvedValue('test-assign-event-id'),
}))

import { assignmentsService } from '../src/services/assignments.service'
import { prisma } from '../src/config/db'
import { restaurantServiceClient } from '../src/clients/restaurant-service.client'
import { enqueueOutbox } from '../src/events/outbox'

const mocked = prisma as unknown as {
  assignment: { findFirst: jest.Mock; findMany: jest.Mock; create: jest.Mock }
  driver: { findMany: jest.Mock; findUnique: jest.Mock; update: jest.Mock }
}
const mockedRestaurant = restaurantServiceClient as unknown as { getRestaurant: jest.Mock }
const mockedEnqueue = enqueueOutbox as jest.Mock

const driverAt = (id: number, lat: number, lng: number) => ({
  id,
  userId: id * 10,
  status: 'ONLINE',
  lat,
  lng,
})

describe('assignmentsService.assignForOrder', () => {
  it('picks the nearest ONLINE driver when restaurant has geo', async () => {
    mocked.assignment.findFirst.mockResolvedValueOnce(null)
    mockedRestaurant.getRestaurant.mockResolvedValueOnce({
      id: 99,
      name: 'Pizza',
      lat: 23.78,
      lng: 90.41,
    })
    mocked.assignment.findMany.mockResolvedValueOnce([])
    mocked.driver.findMany.mockResolvedValueOnce([
      driverAt(1, 25.0, 92.0),  // far
      driverAt(2, 23.79, 90.42), // very close — should win
      driverAt(3, 24.0, 91.0),   // mid
    ])
    mocked.driver.findUnique.mockResolvedValueOnce({ id: 2, status: 'ONLINE' })
    mocked.assignment.create.mockResolvedValueOnce({ id: 500, orderId: 42, driverId: 2 })
    mocked.driver.update.mockResolvedValueOnce({})

    const result = await assignmentsService.assignForOrder(42, 99)

    expect(result.status).toBe('assigned')
    expect(result.driverId).toBe(2)
    expect(mocked.driver.update).toHaveBeenCalledWith({
      where: { id: 2 },
      data: { status: 'ASSIGNED' },
    })
    expect(mockedEnqueue).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        type: 'delivery.assigned',
        payload: expect.objectContaining({ orderId: 42, driverId: 2, restaurantId: 99 }),
      }),
      undefined,
    )
  })

  it('picks the first driver when restaurant has no geo (still online)', async () => {
    mocked.assignment.findFirst.mockResolvedValueOnce(null)
    mockedRestaurant.getRestaurant.mockResolvedValueOnce({ id: 99, name: 'X', lat: null, lng: null })
    mocked.assignment.findMany.mockResolvedValueOnce([])
    mocked.driver.findMany.mockResolvedValueOnce([driverAt(7, 0, 0), driverAt(8, 1, 1)])
    mocked.driver.findUnique.mockResolvedValueOnce({ id: 7, status: 'ONLINE' })
    mocked.assignment.create.mockResolvedValueOnce({ id: 501, orderId: 42, driverId: 7 })
    mocked.driver.update.mockResolvedValueOnce({})

    const result = await assignmentsService.assignForOrder(42, 99)
    expect(result.status).toBe('assigned')
    expect(result.driverId).toBe(7)
  })

  it('returns no_drivers when nobody is online', async () => {
    mocked.assignment.findFirst.mockResolvedValueOnce(null)
    mockedRestaurant.getRestaurant.mockResolvedValueOnce({ id: 99, name: 'X', lat: 0, lng: 0 })
    mocked.assignment.findMany.mockResolvedValueOnce([])
    mocked.driver.findMany.mockResolvedValueOnce([])

    const result = await assignmentsService.assignForOrder(42, 99)
    expect(result.status).toBe('no_drivers')
    expect(mocked.assignment.create).not.toHaveBeenCalled()
    expect(mockedEnqueue).not.toHaveBeenCalled()
  })

  it('returns duplicate when the order already has an active assignment', async () => {
    mocked.assignment.findFirst.mockResolvedValueOnce({ id: 600, orderId: 42, driverId: 3 })
    const result = await assignmentsService.assignForOrder(42, 99)
    expect(result.status).toBe('duplicate')
    expect(result.assignmentId).toBe(600)
    expect(mockedRestaurant.getRestaurant).not.toHaveBeenCalled()
  })

  it('skips drivers that already saw an offer for this order', async () => {
    mocked.assignment.findFirst.mockResolvedValueOnce(null)
    mockedRestaurant.getRestaurant.mockResolvedValueOnce({ id: 99, name: 'X', lat: 0, lng: 0 })
    mocked.assignment.findMany.mockResolvedValueOnce([{ driverId: 1 }])
    mocked.driver.findMany.mockResolvedValueOnce([driverAt(2, 0.5, 0.5)])
    mocked.driver.findUnique.mockResolvedValueOnce({ id: 2, status: 'ONLINE' })
    mocked.assignment.create.mockResolvedValueOnce({ id: 700, orderId: 42, driverId: 2 })
    mocked.driver.update.mockResolvedValueOnce({})

    await assignmentsService.assignForOrder(42, 99)

    expect(mocked.driver.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: 'ONLINE',
          id: { notIn: [1] },
        }),
      }),
    )
  })

  it('returns no_drivers if the picked driver flipped status mid-tx', async () => {
    mocked.assignment.findFirst.mockResolvedValueOnce(null)
    mockedRestaurant.getRestaurant.mockResolvedValueOnce({ id: 99, name: 'X', lat: 0, lng: 0 })
    mocked.assignment.findMany.mockResolvedValueOnce([])
    mocked.driver.findMany.mockResolvedValueOnce([driverAt(1, 0, 0)])
    // re-read inside tx says the driver is no longer ONLINE
    mocked.driver.findUnique.mockResolvedValueOnce({ id: 1, status: 'PICKING_UP' })

    const result = await assignmentsService.assignForOrder(42, 99)
    expect(result.status).toBe('no_drivers')
    expect(mocked.assignment.create).not.toHaveBeenCalled()
  })
})
