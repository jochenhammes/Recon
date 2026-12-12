import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Every bundled model ships its NOTICE and the licence text its licence requires (Apache-2.0: full text; CC BY: URI). */
const MODELS = join(__dirname, "../../public/models");
const LICENCE_FILE: Record<string, string> = { "Apache-2.0": "LICENSE-Apache-2.0.txt", "CC-BY-4.0": "LICENSE-CC-BY-4.0.txt" };

describe("bundled model licences", () => {
  const dirs = readdirSync(MODELS, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  it("finds the models", () => expect(dirs.length).toBeGreaterThanOrEqual(4));
  for (const dir of dirs) {
    it(dir, () => {
      const meta = JSON.parse(readFileSync(join(MODELS, dir, "model.json"), "utf8")) as { license?: string };
      const file = meta.license && LICENCE_FILE[meta.license];
      expect(file, `${dir}: licence "${meta.license}" not on the list of redistributable licences`).toBeTruthy();
      expect(existsSync(join(MODELS, dir, file!)), `${dir}/${file}`).toBe(true);
      const notice = readFileSync(join(MODELS, dir, "NOTICE.txt"), "utf8");
      expect(notice).toContain(file!);
      if (meta.license === "Apache-2.0") expect(readFileSync(join(MODELS, dir, file!), "utf8")).toContain("TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION");
    });
  }
});
