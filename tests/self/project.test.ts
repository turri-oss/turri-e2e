import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { changedFiles, configValue, setConfig, snapshot, type Project } from "../../src/project.ts";

let dir: string;
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function project(): Project {
  dir = mkdtempSync(join(tmpdir(), "turri-e2e-self-"));
  return { fixture: "self", root: dir, dir, runs: 0 };
}

describe("a project's config", () => {
  it("replaces a key in its place and adds a new one at the end", () => {
    const p = project();
    writeFileSync(join(p.dir, "config.turri.yaml"), "# models\nmodule: tally.plain\nreview: true\n");
    setConfig(p, { review: false, "coding-model": "amazon-bedrock/global.anthropic.claude-haiku-5-5:low" });
    expect(configValue(p, "review")).toBe("false");
    expect(configValue(p, "module")).toBe("tally.plain");
    expect(configValue(p, "coding-model")).toBe("amazon-bedrock/global.anthropic.claude-haiku-5-5:low");
  });

  it("reads a value with a comment after it as the value alone", () => {
    const p = project();
    writeFileSync(join(p.dir, "config.turri.yaml"), "unittests-script: test_scripts/run.sh   # the unit tests\n");
    expect(configValue(p, "unittests-script")).toBe("test_scripts/run.sh");
  });
});

describe("snapshots", () => {
  it("say each file added, changed and removed outside the folders turri may write", () => {
    const p = project();
    writeFileSync(join(p.dir, "a.plain"), "a");
    writeFileSync(join(p.dir, "b.txt"), "b");
    mkdirSync(join(p.dir, "plain_modules", "m"), { recursive: true });
    const before = snapshot(p.dir, ["plain_modules"]);
    writeFileSync(join(p.dir, "a.plain"), "changed");
    rmSync(join(p.dir, "b.txt"));
    writeFileSync(join(p.dir, "c.txt"), "c");
    writeFileSync(join(p.dir, "plain_modules", "m", "code.py"), "turri's to write");
    expect(changedFiles(before, snapshot(p.dir, ["plain_modules"]))).toEqual(["added c.txt", "changed a.plain", "removed b.txt"]);
  });
});

describe("the cost of a run with no ledger", () => {
  it("adds up what each agent's line says it cost", async () => {
    const { costFromOutput } = await import("../../src/results.ts");
    expect(costFromOutput("  survey · 12s · $0.23\n  check greet · 6s · $0.00\n  compact greet · 28s · $0.26\nCaptured 3 functional specs (2 min)\n")).toBeCloseTo(0.49);
  });
});
