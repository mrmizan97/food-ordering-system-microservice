// Prisma client — log: ['query'] keeps the SQL visible while learning
import { PrismaClient } from '@prisma/client'

export const prisma = new PrismaClient({ log: ['query'] })
