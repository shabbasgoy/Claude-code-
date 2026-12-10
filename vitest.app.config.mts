// The app tests start the real, built hub and drive it. They are slower than the unit tests and
// need a screen, so they have their own command: npm run test:app
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/app/**/*.app.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // One hub at a time: each takes the keyboard focus of the one screen.
    fileParallelism: false,
  },
});
