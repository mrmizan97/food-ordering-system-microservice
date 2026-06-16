// business logic — owns the data, knows nothing about HTTP
import type { Prisma } from '@prisma/client'
import { prisma } from '../config/db'
import type { CreateNotificationInput, UpdateNotificationInput } from '../schemas/notifications.schema'
import { NotFound } from '../utils/http-error'

// Prisma typings for the Json column expect `InputJsonValue`, which is wider than the
// `Record<string, unknown>` we get from Zod. A narrow cast at the boundary keeps the rest of
// the service signature-free of Prisma generics.
const asPrismaCreate = (d: CreateNotificationInput): Prisma.NotificationCreateInput =>
  d as unknown as Prisma.NotificationCreateInput
const asPrismaUpdate = (d: UpdateNotificationInput): Prisma.NotificationUpdateInput =>
  d as unknown as Prisma.NotificationUpdateInput

export const notificationsService = {
  create(data: CreateNotificationInput) {
    return prisma.notification.create({ data: asPrismaCreate(data) })
  },

  list() {
    return prisma.notification.findMany({ orderBy: { createdAt: 'desc' } })
  },

  async getById(id: number) {
    const notification = await prisma.notification.findUnique({ where: { id } })
    if (!notification) throw NotFound('notification not found')
    return notification
  },

  update(id: number, data: UpdateNotificationInput) {
    return prisma.notification.update({ where: { id }, data: asPrismaUpdate(data) })
  },

  remove(id: number) {
    return prisma.notification.delete({ where: { id } })
  },

  // Block I — customer-facing read API. Scoped to the caller's customerId so a
  // customer can never see another's feed. Unread (readAt = null) bubble to
  // the top, then within each bucket newest first.
  listForCustomer(customerId: number) {
    return prisma.notification.findMany({
      where: { customerId },
      orderBy: [{ readAt: 'asc' }, { createdAt: 'desc' }],
    })
  },

  async markRead(customerId: number, id: number) {
    const n = await prisma.notification.findUnique({ where: { id } })
    if (!n || n.customerId !== customerId) throw NotFound('notification not found')
    if (n.readAt !== null) return n // already read — idempotent
    return prisma.notification.update({ where: { id }, data: { readAt: new Date() } })
  },
}
