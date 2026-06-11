// route table — wires URLs to validation + controller; no business logic here
import { Router } from 'express'
import { authController } from '../controllers/auth.controller'
import { validateBody } from '../middlewares/validate'
import { asyncHandler } from '../utils/async-handler'
import { registerSchema, loginSchema } from '../schemas/auth.schema'

export const authRouter = Router()

authRouter.post('/register', validateBody(registerSchema), asyncHandler(authController.register))
authRouter.post('/login', validateBody(loginSchema), asyncHandler(authController.login))
