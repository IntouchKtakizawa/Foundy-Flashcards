import { defineConfig } from 'vitest/config';

// Security-rules tests. They need the Firebase Emulator Suite (Java + firebase-tools):
//   npm run test:rules
export default defineConfig({
  test: {
    environment: 'node',
    include: ['rules-tests/**/*.test.ts'],
    testTimeout: 20_000,
    hookTimeout: 30_000,
    fileParallelism: false,
  },
});
