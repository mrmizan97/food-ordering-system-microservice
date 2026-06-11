/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.test.ts'],
  // JWT_SECRET for the auth middleware — same pattern as the services' env setup
  setupFiles: ['<rootDir>/test/jest.env.ts'],
  clearMocks: true,
}
