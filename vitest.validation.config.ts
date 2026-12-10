import { defineConfig } from "vitest/config";

/**
 * Validation runs against licensed data that is not part of the repository (GAAIN; terms of use). Data under
 * data/ (git-ignored). Example: CENTAUR_DATA=data/centaur npx vitest run -c vitest.validation.config.ts
 */
export default defineConfig({
  test: {
    environment: "node",
    setupFiles: ["src/test/setup.ts"],
    include: ["scripts/**/*.test.ts"],
    testTimeout: 24 * 3600e3,
  },
});
