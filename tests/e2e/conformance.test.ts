import { join } from "node:path";
import { describe, test, type ExpectStatic } from "vitest";
import { tail } from "../../src/commands.ts";
import { useE2E, type E2E } from "../../src/e2e.ts";
import { expectConformanceTested, expectNothingRunning, expectScriptPasses } from "../../src/invariants.ts";
import { changedFiles, editFile, removeFile, type Project, type Snapshot } from "../../src/project.ts";
import { drift, driftCases, lineage, moduleDir, pulseCases, uncommitted } from "../../src/read.ts";
import { built, codeFiles, TALLY } from "./shared.ts";

/**
 * Conformance tests: black-box tests of exactly each functional spec's scenarios, each labelled with its scenario-id,
 * written into plain_modules/<module>/tests and recorded in tests/.turri.json (docs/regenerating.md).
 */

const CONFORMANCE = { "conformance-tests": true } as const;

/**
 * One agent writes the conformance tests and fixes the code (turri-core #7): where a test shows the code disagrees with
 * ***plain, a conformance pulse changes the code too. tally's code was built from the ***plain its tests are written
 * from, so a change to it is said beside the test, for a person to look at - it is not a broken promise. What is
 * promised of one: it is committed with the tests, and the unit tests still pass on it.
 */
async function expectCodeKeptOrFixed(expect: ExpectStatic, e2e: E2E, project: Project, before: Snapshot): Promise<void> {
  const changed = changedFiles(before, codeFiles(project, "tally"));
  if (changed.length === 0) return;
  await e2e.note(`the conformance agent changed tally's code, which its unit tests passed: ${changed.join(", ")}`);
  expect.soft(uncommitted(project.dir, "tally"), "the conformance agent's code fix was left uncommitted").toEqual([]);
  await expectScriptPasses(expect, project, "unittests-script", [join(moduleDir(project.dir, "tally"), "code")], "the unit tests of tally, after the conformance agent changed its code", TALLY);
}

describe("conformance tests", () => {
  test.concurrent("with conformance on, every scenario is carried out by a test labelled with its scenario-id", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli", CONFORMANCE);
    const { outcome } = await e2e.regenerateAndCheck(project, ["tally.plain"], TALLY, { before: e2e.snapshot(project) });
    // Complete with conformance on: the code built, and its conformance tests written for it.
    if (outcome === "completed") await expectConformanceTested(ctx.expect, project, TALLY);
    e2e.expectWithinBudget();
  });

  test.concurrent("a scenario changed, its functional spec not, rewrites the tests and queues no code pulse", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = await built(e2e, { config: CONFORMANCE });
    if (project === undefined) return;
    editFile(project, join("tests", "tally", "count-words.plain"), (text) => text.replace('`tally words "one two three"` prints `3`.', '`tally words "one two three four"` prints `4`.'));
    ctx.expect.soft(driftCases(drift(project.dir, "tally.plain")), "a scenario changed is no code work").toEqual({ add: [], patch: [], delete: [], again: [] });
    const code = codeFiles(project, "tally");

    const { outcome, runs } = await e2e.regenerateAndCheck(project, ["tally.plain"], TALLY, { before: e2e.snapshot(project) });
    ctx.expect.soft(runs.flatMap((run) => run.report?.pulses.list.map((pulse) => pulse.kind) ?? []), "a scenario changed queued a pulse that is not a conformance pulse").not.toContain("code");
    await expectCodeKeptOrFixed(ctx.expect, e2e, project, code);
    if (outcome === "completed") await expectConformanceTested(ctx.expect, project, TALLY);
    e2e.expectWithinBudget();
  });

  test.concurrent("a scenario-id renamed is relabelled by turri itself, no test rewritten", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = await built(e2e, { config: CONFORMANCE });
    if (project === undefined) return;
    editFile(project, join("tests", "tally", "count-words.plain"), (text) => text.replace("\n# three-words\n", "\n# three-plain-words\n"));
    const code = codeFiles(project, "tally");

    const { outcome, runs } = await e2e.regenerateAndCheck(project, ["tally.plain"], TALLY, { before: e2e.snapshot(project) });
    const entries = runs.flatMap((run) => run.entries);
    ctx.expect.soft(
      entries.filter((entry) => entry.kind === "loop.renamed").map((entry) => (entry.kind === "loop.renamed" ? `${entry.what} ${entry.from} -> ${entry.to}` : "")),
      "the ledger records the rename",
    ).toEqual([ctx.expect.stringMatching(/^scenario-id \S*three-words -> \S*three-plain-words$/)]);
    ctx.expect.soft(runs.reduce((sum, run) => sum + (run.report?.pulses.counts.total ?? 0), 0), "a pure rename ran a pulse").toBe(0);
    ctx.expect.soft(codeFiles(project, "tally"), "a scenario-id renamed, and the code changed").toEqual(code);
    if (outcome === "completed") await expectConformanceTested(ctx.expect, project, TALLY);
    e2e.expectWithinBudget();
  });

  test.concurrent("with conformance on, a renamed func-id is renamed in the records and the tests' labels alone", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = await built(e2e, { config: CONFORMANCE });
    if (project === undefined) return;
    editFile(project, "tally.plain", (text) => text.replace("\n# count-words\n", "\n# word-count\n"));
    editFile(project, join("tests", "tally", "count-words.plain"), (text) => text.replace("func_id: count-words", "func_id: word-count"));
    ctx.expect.soft(driftCases(drift(project.dir, "tally.plain")), "a pure rename is no work for an agent").toEqual({ add: [], patch: [], delete: [], again: [] });
    const code = codeFiles(project, "tally");

    const { outcome, runs } = await e2e.regenerateAndCheck(project, ["tally.plain"], TALLY, { before: e2e.snapshot(project) });
    ctx.expect.soft(
      runs.flatMap((run) => run.entries).filter((entry) => entry.kind === "loop.renamed").map((entry) => (entry.kind === "loop.renamed" ? `${entry.what} ${entry.from} -> ${entry.to}` : "")),
      "the ledger records the rename",
    ).toEqual([ctx.expect.stringMatching(/^func-id \S*count-words -> \S*word-count$/)]);
    ctx.expect.soft(pulseCases(runs.flatMap((run) => run.view?.pulses ?? [])), "a pure rename queued work for an agent").toEqual({ add: [], patch: [], delete: [], again: [] });
    ctx.expect.soft(codeFiles(project, "tally"), "the rename changed the code").toEqual(code);
    if (outcome === "completed") await expectConformanceTested(ctx.expect, project, TALLY);
    e2e.expectWithinBudget();
  });

  test.concurrent("turri conform writes the conformance tests of code built with them off", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = await built(e2e);
    if (project === undefined) return;
    const code = codeFiles(project, "tally");
    const result = await e2e.turri(project, ["conform", "tally.plain"], { heavy: true, happyPath: true });
    await expectNothingRunning(ctx.expect, project, result.pid);
    await expectCodeKeptOrFixed(ctx.expect, e2e, project, code);
    if (result.code === 0) await expectConformanceTested(ctx.expect, project, TALLY);
    else await e2e.note(`turri conform did not pass (exit ${result.code}):\n${tail(result.output, 10)}`);
    e2e.expectWithinBudget();
  });

  test.concurrent("turri conform --from-scratch writes the tests again, their lineage keeping the old ones", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = await built(e2e, { config: CONFORMANCE });
    if (project === undefined) return;
    const before = lineage(project.dir, "tally").map((commit) => commit.hash);
    const result = await e2e.turri(project, ["conform", "tally.plain", "--from-scratch"], { heavy: true, happyPath: true });
    await expectNothingRunning(ctx.expect, project, result.pid);
    const after = lineage(project.dir, "tally").map((commit) => commit.hash);
    ctx.expect.soft(before.filter((hash) => !after.includes(hash)), "the lineage lost commits").toEqual([]);
    ctx.expect.soft(after.length, "the tests taken out and written again, and nothing was committed").toBeGreaterThan(before.length);
    if (result.code === 0) await expectConformanceTested(ctx.expect, project, TALLY);
    else await e2e.note(`turri conform --from-scratch did not pass (exit ${result.code}):\n${tail(result.output, 10)}`);
    e2e.expectWithinBudget();
  });

  test.concurrent("a functional spec with no test plain file is not conformance tested, and the run report counts it so", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli", CONFORMANCE);
    removeFile(project, join("tests", "tally", "count-lines.plain"));
    const { outcome, runs } = await e2e.regenerateAndCheck(project, ["tally.plain"], TALLY, { before: e2e.snapshot(project) });
    const last = runs.at(-1)!;
    const counted = last.report?.functionalities?.modules.find((module) => module.module === "tally");
    ctx.expect.soft(counted?.specified, "the run report does not count tally's two functional specs").toBe(2);
    ctx.expect.soft(counted?.with_scenarios, "the run report counts a functional spec with no test plain file as one with scenarios").toBe(1);
    const conformance = new Set((last.report?.pulses.list ?? []).filter((pulse) => pulse.kind === "conformance").map((pulse) => pulse.id));
    const tested = pulseCases(runs.flatMap((run) => run.view?.pulses ?? []).filter((pulse) => conformance.has(pulse.id)));
    ctx.expect.soft([...tested.add, ...tested.patch, ...tested.again], "a conformance pulse was queued for a functional spec with no scenarios").not.toContain("tally:count-lines");
    if (outcome === "completed") {
      ctx.expect.soft(counted?.conformance_tested, "completed, and the run report does not count count-words as conformance tested").toBe(1);
      await expectConformanceTested(ctx.expect, project, TALLY);
    }
    e2e.expectWithinBudget();
  });
});
