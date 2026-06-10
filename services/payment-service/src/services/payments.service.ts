// business logic — owns the data, knows nothing about HTTP
import { prisma } from '../config/db'
import type { CreatePaymentInput, UpdatePaymentInput } from '../schemas/payments.schema'
import { NotFound } from '../utils/http-error'

export const paymentsService = {
  create(data: CreatePaymentInput) {
    return prisma.payment.create({ data })
  },

  list(orderId?: number) {
    return prisma.payment.findMany({
      where: orderId ? { orderId } : undefined,
      orderBy: { createdAt: 'desc' },
    })
  },

  async getById(id: number) {
    const payment = await prisma.payment.findUnique({ where: { id } })
    if (!payment) throw NotFound('payment not found')
    return payment
  },

  update(id: number, data: UpdatePaymentInput) {
    return prisma.payment.update({ where: { id }, data })
  },

  remove(id: number) {
    return prisma.payment.delete({ where: { id } })
  },
}
