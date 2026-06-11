// auth input contracts — what /auth/register and /auth/login accept over HTTP
import { z } from 'zod'

// ADMIN is deliberately absent: admins are provisioned via the users CRUD, never via self-signup
export const RegisterableRole = z.enum(['CUSTOMER', 'RESTAURANT_OWNER', 'DELIVERY_AGENT'])

export const registerSchema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
  phone: z.string().optional(),
  password: z.string().min(8),
  role: RegisterableRole.optional().default('CUSTOMER'),
})

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
})

export type RegisterInput = z.infer<typeof registerSchema>
export type LoginInput = z.infer<typeof loginSchema>
