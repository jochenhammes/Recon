import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CSP } from "./csp";

describe("Content Security Policy", () => {
  it("the service worker sends the same policy as the page", () => {
    const sw = readFileSync("public/coi-serviceworker.js", "utf8");
    const m = sw.match(/^const RECON_CSP = (".*");$/m);
    expect(m).not.toBeNull();
    expect(JSON.parse((m as RegExpMatchArray)[1])).toBe(CSP);
  });
  it("the self-hosting nginx example sends the same policy", () => {
    const conf = readFileSync("docs/self-hosting/nginx.conf", "utf8");
    expect(conf).toContain(`add_header Content-Security-Policy "${CSP}" always;`);
  });
  it("allows connections to the own origin only", () => {
    const connect = CSP.split("; ").find((d) => d.startsWith("connect-src"));
    expect(connect).toBe("connect-src 'self' blob: data:");
    expect(CSP).toContain("form-action 'none'");
    expect(CSP).toContain("object-src 'none'");
    expect(CSP).not.toMatch(/https?:/);
  });
});
