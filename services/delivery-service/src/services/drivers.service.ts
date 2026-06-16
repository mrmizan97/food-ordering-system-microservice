import { prisma } from '../config/db'
import type { GoOnlineInput, UpdateLocationInput } from '../schemas/drivers.schema'
import { Conflict, NotFound } from '../utils/http-error'

export const driversService = {
  async getMine(userId: number) {
    const driver = await prisma.driver.findUnique({ where: { userId } })
    if (!driver) throw NotFound('not registered as a driver yet — POST /drivers/online first')
    return driver
  },

  // Upsert: first time we see this DELIVERY_AGENT user, create the row.
  // Subsequent calls just flip status + location.
  async goOnline(userId: number, input: GoOnlineInput) {
    const existing = await prisma.driver.findUnique({ where: { userId } })
    if (existing && existing.status !== 'OFFLINE' && existing.status !== 'ONLINE') {
      throw Conflict(`cannot go online while in status ${existing.status}`)
    }
    return prisma.driver.upsert({
      where: { userId },
      create: { userId, status: 'ONLINE', lat: input.lat, lng: input.lng },
      update: { status: 'ONLINE', lat: input.lat, lng: input.lng },
    })
  },

  async goOffline(userId: number) {
    const driver = await prisma.driver.findUnique({ where: { userId } })
    if (!driver) throw NotFound('driver not found')
    if (driver.status !== 'ONLINE' && driver.status !== 'OFFLINE') {
      throw Conflict(`cannot go offline while in status ${driver.status} — finish your assignment first`)
    }
    return prisma.driver.update({ where: { userId }, data: { status: 'OFFLINE' } })
  },

  async updateLocation(userId: number, input: UpdateLocationInput) {
    const driver = await prisma.driver.findUnique({ where: { userId } })
    if (!driver) throw NotFound('driver not found')
    return prisma.driver.update({
      where: { userId },
      data: { lat: input.lat, lng: input.lng },
    })
  },
}
