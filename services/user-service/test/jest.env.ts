// runs before each test file, before any module is required.
// satisfies env.ts boot validation — values are dummies; the real prisma client never connects
// because src/config/db.ts is jest-mocked in the test files.
process.env.NODE_ENV = 'test'
process.env.PORT = '4101'
process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test'
process.env.JWT_SECRET = 'test-secret-at-least-16-chars'
