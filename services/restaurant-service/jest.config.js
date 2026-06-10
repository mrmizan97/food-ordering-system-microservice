/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.test.ts'],
  // env loaded via src/config/env.ts — give it sane defaults so the boot validation passes
  // without anyone needing a real DATABASE_URL since prisma is mocked
  setupFiles: ['<rootDir>/test/jest.env.ts'],
  clearMocks: true,
}
