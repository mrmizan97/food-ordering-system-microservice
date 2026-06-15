// route table — wires URLs to validation + controller; no business logic here
import { Router } from 'express'
import { usersController } from '../controllers/users.controller'
import { validateBody } from '../middlewares/validate'
import { asyncHandler } from '../utils/async-handler'
import { createUserSchema, updateUserSchema } from '../schemas/users.schema'

export const usersRouter = Router()

usersRouter.post('/', validateBody(createUserSchema), asyncHandler(usersController.create))
usersRouter.get('/', asyncHandler(usersController.list))
// /me must come before /:id so the param matcher doesn't swallow it
usersRouter.get('/me', asyncHandler(usersController.getMe))
usersRouter.patch('/me', validateBody(updateUserSchema), asyncHandler(usersController.updateMe))
usersRouter.get('/:id', asyncHandler(usersController.getById))
usersRouter.patch('/:id', validateBody(updateUserSchema), asyncHandler(usersController.update))
usersRouter.delete('/:id', asyncHandler(usersController.remove))
