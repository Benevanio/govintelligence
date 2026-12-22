/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/__tests__/**/*.ts', '**/*.test.ts', '**/*.spec.ts'],
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: 'tsconfig.json', isolatedModules: true }],
    // Pacotes só ESM (leitor de HTML, cookie); o Jest precisa deles em CommonJS.
    '^.+\\.js$': ['ts-jest', { tsconfig: { allowJs: true, module: 'commonjs', target: 'es2022' }, isolatedModules: true }],
  },
  transformIgnorePatterns: ['/node_modules/(?!(cookie|css-select|css-what|dom-serializer|domelementtype|domhandler|domutils|entities|nth-check|boolbase|node-html-parser)/)'],
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json'],
  collectCoverageFrom: ['src/**/*.ts', '!src/**/*.d.ts', '!src/main.ts', '!src/database/seed.ts'],
  coverageDirectory: 'coverage',
  // Tipos são verificados por `npm run typecheck`; aqui só se transpila.
  verbose: true,
  // scrypt N=131072 (auth) é lento de propósito; sandbox/CI precisam de folga.
  testTimeout: 30_000,
};
