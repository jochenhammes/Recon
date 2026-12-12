import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * macOS and Windows file systems ignore case: `T.tsx` next to `t.ts` resolves "./T" to the wrong file there
 * (build fails on a Mac while Linux CI passes). Module names in one folder must differ by more than case.
 */
function collisions(dir: string): string[] {
  const out: string[] = [];
  const seen = new Map<string, string>();
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== "node_modules") out.push(...collisions(p));
      continue;
    }
    // module specifier without extension, as imports name it
    const key = name.replace(/\.(test\.)?(tsx?|jsx?|mjs|cjs)$/, "").toLowerCase() + (/\.test\./.test(name) ? ".test" : "");
    const prev = seen.get(key);
    if (prev) out.push(`${join(dir, prev)} ↔ ${p}`);
    else seen.set(key, name);
  }
  return out;
}

describe("file names", () => {
  it("no two modules in a folder differ only in case or extension", () => {
    expect(collisions(join(__dirname))).toEqual([]);
  });
});
