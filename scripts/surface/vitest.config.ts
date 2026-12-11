import { defineConfig } from "vitest/config";

// Surface scripts (not part of `npm test`), run from the repository root, e.g.
//   npx vitest run --config scripts/surface/vitest.config.ts
// Settings come from environment variables, see build.run.ts.
export default defineConfig({
  test: {
    root: ".",
    include: ["scripts/surface/*.run.ts"],
    environment: "node",
    setupFiles: ["src/test/setup.ts"],
    testTimeout: 7 * 24 * 3600 * 1000,
    pool: "forks",
    // one process: the scripts use all cores themselves; parallel runs are started with SHARD
    fileParallelism: false,
    // print progress immediately instead of buffering it until the run ends
    disableConsoleIntercept: true,
  },
});
