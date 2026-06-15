// auth flow tests with prisma mocked — bcrypt and jwt run for REAL, so we assert on
// actual hashes and actually-verifiable tokens rather than mocks of them.

import request from 'supertest'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { Prisma } from '@prisma/client'

jest.mock('../src/config/db', () => ({
  prisma: {
    user: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    $queryRaw: jest.fn(),
    $disconnect: jest.fn(),
  },
}))

// import AFTER the mock so the services pick up the mocked prisma
import { createApp } from '../src/app'
import { prisma } from '../src/config/db'

const app = createApp()
const mocked = prisma as unknown as {
  user: {
    create: jest.Mock
    findMany: jest.Mock
    findUnique: jest.Mock
    update: jest.Mock
    delete: jest.Mock
  }
}

const JWT_SECRET = 'test-secret-at-least-16-chars' // must match test/jest.env.ts
const PASSWORD = 'correct-horse-battery'
// hashed once up front — bcrypt is intentionally slow, no need to re-hash per test
const passwordHash = bcrypt.hashSync(PASSWORD, 10)

const dbUser = {
  id: 7,
  name: 'Mizan',
  email: 'mizan@test.com',
  phone: null,
  passwordHash,
  role: 'CUSTOMER' as const,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
}

// helper to build the Prisma error class used by the error handler's instanceof check
const prismaError = (code: string, msg = 'mock prisma error') =>
  new Prisma.PrismaClientKnownRequestError(msg, { code, clientVersion: '5.22.0' })

describe('POST /auth/register', () => {
  it('201: hashes the password, returns a verifiable token and a sanitized user', async () => {
    mocked.user.create.mockResolvedValueOnce(dbUser)
    const res = await request(app)
      .post('/auth/register')
      .send({ name: 'Mizan', email: 'mizan@test.com', password: PASSWORD })
    expect(res.status).toBe(201)

    // prisma received a bcrypt hash, never the plaintext password
    const createArg = mocked.user.create.mock.calls[0][0]
    expect(createArg.data.passwordHash).toMatch(/^\$2[aby]\$/)
    expect(bcrypt.compareSync(PASSWORD, createArg.data.passwordHash)).toBe(true)
    expect(createArg.data).not.toHaveProperty('password')
    expect(createArg.data.role).toBe('CUSTOMER') // zod default kicks in

    // token verifies against our secret and carries the gateway identity claims
    const payload = jwt.verify(res.body.token, JWT_SECRET) as jwt.JwtPayload
    expect(payload.sub).toBe('7')
    expect(payload.role).toBe('CUSTOMER')
    expect(payload.email).toBe('mizan@test.com')

    expect(res.body.user.id).toBe(7)
    expect(res.body.user).not.toHaveProperty('passwordHash')
  })

  it('400 on short password (Zod validator runs before prisma)', async () => {
    const res = await request(app)
      .post('/auth/register')
      .send({ name: 'A', email: 'a@test.com', password: 'short' })
    expect(res.status).toBe(400)
    expect(res.body.error).toHaveProperty('password')
    expect(mocked.user.create).not.toHaveBeenCalled()
  })

  it('400 when role is ADMIN — admins are not self-registrable', async () => {
    const res = await request(app)
      .post('/auth/register')
      .send({ name: 'A', email: 'a@test.com', password: 'long-enough-pw', role: 'ADMIN' })
    expect(res.status).toBe(400)
    expect(res.body.error).toHaveProperty('role')
    expect(mocked.user.create).not.toHaveBeenCalled()
  })

  it('409 when prisma raises P2002 (duplicate email)', async () => {
    mocked.user.create.mockRejectedValueOnce(prismaError('P2002'))
    const res = await request(app)
      .post('/auth/register')
      .send({ name: 'A', email: 'dup@test.com', password: 'long-enough-pw' })
    expect(res.status).toBe(409)
    expect(res.body.error).toBe('unique constraint violation')
  })
})

describe('POST /auth/login', () => {
  it('200 with a verifiable token on correct credentials', async () => {
    mocked.user.findUnique.mockResolvedValueOnce(dbUser)
    const res = await request(app)
      .post('/auth/login')
      .send({ email: 'mizan@test.com', password: PASSWORD })
    expect(res.status).toBe(200)
    expect(mocked.user.findUnique).toHaveBeenCalledWith({ where: { email: 'mizan@test.com' } })

    const payload = jwt.verify(res.body.token, JWT_SECRET) as jwt.JwtPayload
    expect(payload.sub).toBe('7')
    expect(payload.role).toBe('CUSTOMER')
    expect(payload.email).toBe('mizan@test.com')
    expect(res.body.user).not.toHaveProperty('passwordHash')
  })

  it('401 on wrong password', async () => {
    mocked.user.findUnique.mockResolvedValueOnce(dbUser)
    const res = await request(app)
      .post('/auth/login')
      .send({ email: 'mizan@test.com', password: 'definitely-wrong' })
    expect(res.status).toBe(401)
    expect(res.body.error).toBe('invalid credentials')
  })

  it('401 on unknown email — same message, no account enumeration', async () => {
    mocked.user.findUnique.mockResolvedValueOnce(null)
    const res = await request(app)
      .post('/auth/login')
      .send({ email: 'nobody@test.com', password: PASSWORD })
    expect(res.status).toBe(401)
    expect(res.body.error).toBe('invalid credentials')
  })

  it('401 for a legacy user with no passwordHash — same message again', async () => {
    mocked.user.findUnique.mockResolvedValueOnce({ ...dbUser, passwordHash: null })
    const res = await request(app)
      .post('/auth/login')
      .send({ email: 'mizan@test.com', password: PASSWORD })
    expect(res.status).toBe(401)
    expect(res.body.error).toBe('invalid credentials')
  })
})

describe('passwordHash never leaves the service', () => {
  it('GET /users/:id strips passwordHash from a hash-bearing row', async () => {
    mocked.user.findUnique.mockResolvedValueOnce(dbUser)
    // self-fetch: caller id matches the requested user, no admin needed
    const res = await request(app)
      .get('/users/7')
      .set('x-user-id', '7')
      .set('x-user-role', 'CUSTOMER')
    expect(res.status).toBe(200)
    expect(res.body.id).toBe(7)
    expect(res.body).not.toHaveProperty('passwordHash')
  })
})
