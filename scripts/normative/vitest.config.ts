import { defineConfig } from "vitest/config";

// Normative-map scripts (not part of `npm test`), run from the repository root, e.g.
//   npx vitest run --config scripts/normative/vitest.config.ts process
// Settings come from environment variables, see README.md.
export default defineConfig({
  test: {
    root: ".",
    include: ["scripts/normative/*.run.ts"],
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
