import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FIXTURES } from "../../src/settings.ts";
import { missingLabels, scenarioLabel, scenariosOf } from "../../src/scenarios.ts";

let dir: string | undefined;
afterEach(() => {
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
});

describe("scenarios", () => {
  it("reads every scenario of the cli fixture's test plain files", () => {
    expect(scenariosOf(join(FIXTURES, "cli"), "tally").map(scenarioLabel).sort()).toEqual([
      "conformance scenario extra-whitespace of tally:count-words",
      "conformance scenario missing-file of tally:count-lines",
      "conformance scenario three-words of tally:count-words",
      "conformance scenario two-lines of tally:count-lines",
    ]);
  });

  it("finds a label whole, never inside a longer one, whatever its case and spacing", () => {
    dir = mkdtempSync(join(tmpdir(), "turri-e2e-self-"));
    mkdirSync(join(dir, "node_modules"));
    writeFileSync(join(dir, "test_tally.py"), "# Conformance  scenario three-words of tally:count-words\n# conformance scenario two-lines-2 of tally:count-lines\n");
    writeFileSync(join(dir, "node_modules", "x.py"), "# conformance scenario missing-file of tally:count-lines\n");
    expect(
      missingLabels(dir, ["conformance scenario three-words of tally:count-words", "conformance scenario two-lines of tally:count-lines", "conformance scenario missing-file of tally:count-lines"]),
    ).toEqual(["conformance scenario two-lines of tally:count-lines", "conformance scenario missing-file of tally:count-lines"]);
  });
});
