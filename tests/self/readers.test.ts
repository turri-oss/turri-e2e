import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { drift, driftCases, lineage, regenerated, uncommitted } from "../../src/read.ts";
import { FIXTURES } from "../../src/settings.ts";
import { turri } from "../../src/turri.ts";

// The readers and the binary against the turri the suite runs, on a fresh copy of a fixture - no model, nothing built.
const dir = mkdtempSync(join(tmpdir(), "turri-e2e-readers-"));
cpSync(join(FIXTURES, "cli"), dir, { recursive: true });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("the readers, on a project nothing is built in", () => {
  it("read the drift as every functional spec to add", () => {
    const reports = drift(dir, "tally.plain");
    expect(regenerated(reports)).toBe(false);
    expect(driftCases(reports)).toEqual({ add: ["tally:count-lines", "tally:count-words"], patch: [], delete: [], again: [] });
  });

  it("read no lineage and nothing uncommitted", () => {
    expect(lineage(dir, "tally")).toEqual([]);
    expect(uncommitted(dir, "tally")).toEqual([]);
  });

  it("run turri itself: parse passes the fixture", async () => {
    const parsed = await turri(["parse", "tally.plain"], { cwd: dir });
    expect(parsed.code, parsed.output).toBe(0);
  }, 60_000);
});
