// runs before each test file, before any module is required.
// the auth middleware reads JWT_SECRET when createApp wires it — must exist beforehand.
process.env.JWT_SECRET = 'test-secret-at-least-16-chars'
