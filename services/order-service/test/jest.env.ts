// runs before each test file, before any module is required.
// satisfies env.ts boot validation — values are dummies; the real prisma client never connects
// because src/config/db.ts is jest-mocked in the test files. Same goes for the upstream HTTP
// clients — they're mocked to keep tests offline.
process.env.NODE_ENV = 'test'
process.env.PORT = '4103'
process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test'
process.env.USER_SERVICE_URL = 'http://user-service.test'
process.env.RESTAURANT_SERVICE_URL = 'http://restaurant-service.test'
process.env.HTTP_CLIENT_TIMEOUT_MS = '500'
