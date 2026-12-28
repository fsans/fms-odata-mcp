import base from './jest.config.js';

// The default setup file strips FM_* variables, so live tests run without it.
export default {
  ...base,
  setupFiles: [],
  testMatch: ['**/tests/live/**/*.test.ts'],
  testTimeout: 60000,
};
