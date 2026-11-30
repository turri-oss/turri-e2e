import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "vitest";
import { tail } from "../../src/commands.ts";
import { useE2E } from "../../src/e2e.ts";
import { expectNothingRunning, type Chain } from "../../src/invariants.ts";
import { changedFiles, editFile, writeFile } from "../../src/project.ts";
import { drift, driftCases, lineage, pulseCases, uncommitted } from "../../src/read.ts";
import { FIXTURES } from "../../src/settings.ts";
import { built, CHAIN, COUNT_WORDS } from "./shared.ts";

/**
 * A chain is built in its tip codebase: app starts from a copy of base's code, and base's own codebase is left behind
 * once app is built on it (docs/regenerating.md).
 */

const hashes = (projectDir: string, module: string) => lineage(projectDir, module).map((commit) => commit.hash);

describe("a chain of modules", () => {
  test.concurrent("a change to the module below is regenerated where the chain is built, the codebase below left behind", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = await built(e2e, { fixture: "chain", chain: CHAIN });
    if (project === undefined) return;
    const baseBefore = hashes(project.dir, "base");
    const appBefore = hashes(project.dir, "app");
    editFile(project, "base.plain", (text) => text.replace(COUNT_WORDS, `${COUNT_WORDS} Text that is empty, or only whitespace, has \`0\` words.`));

    ctx.expect.soft(driftCases(drift(project.dir, "app.plain")), "the drift's plan, in app's codebase").toEqual({ add: [], patch: ["base:count-words"], delete: [], again: [] });
    const { outcome, runs } = await e2e.regenerateAndCheck(project, ["app.plain"], CHAIN, { before: e2e.snapshot(project) });
    ctx.expect.soft(pulseCases(runs.flatMap((run) => run.view?.pulses ?? [])), "what the pulses were queued to regenerate").toEqual({ add: [], patch: ["base:count-words"], delete: [], again: [] });
    ctx.expect.soft(hashes(project.dir, "base"), "base's codebase, left behind, was regenerated").toEqual(baseBefore);
    if (outcome === "completed") ctx.expect.soft(hashes(project.dir, "app").length, "the change landed nowhere in app's codebase").toBeGreaterThan(appBefore.length);
    e2e.expectWithinBudget();
  });

  test.concurrent("--from-scratch-chain regenerates every module of the chain anew, from the bottom, each lineage keeping what it had", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = await built(e2e, { fixture: "chain", chain: CHAIN });
    if (project === undefined) return;
    const before = { base: hashes(project.dir, "base"), app: hashes(project.dir, "app") };
    const { outcome } = await e2e.regenerateAndCheck(project, ["app.plain", "--from-scratch-chain"], CHAIN, { before: e2e.snapshot(project) });
    for (const module of ["base", "app"] as const) {
      const after = hashes(project.dir, module);
      ctx.expect.soft(before[module].filter((hash) => !after.includes(hash)), `commits ${module}'s lineage lost`).toEqual([]);
      if (outcome === "completed") ctx.expect.soft(after.length, `${module} was not regenerated anew`).toBeGreaterThan(before[module].length);
    }
    e2e.expectWithinBudget();
  });

  test.concurrent("a codebase built without a module it now requires stops a headless run, and --start-over starts it over", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("chain");
    const requiring = readFileSync(join(FIXTURES, "chain", "app.plain"), "utf8");
    // First, app on its own: no requires, :Tally: its own.
    writeFile(
      project,
      "app.plain",
      requiring
        .replace("requires:\n  - base\n", "")
        .replace("description: tally - counting the lines of a file too, built on its base.", "description: tally - counting the lines of a file.")
        .replace("***functional specs***", "***definitions***\n\n- :Tally: is the command-line tool `tally`.\n\n***functional specs***"),
    );
    const alone: Chain = { plainFile: "app.plain", modules: ["app"] };
    const first = await e2e.regenerateAndCheck(project, ["app.plain"], alone, { before: e2e.snapshot(project) });
    if (first.outcome !== "completed") return;

    // Then app requires base: its code was not built on base, and has to start over.
    writeFile(project, "app.plain", requiring);
    // Both say so: readDrift, and turri drift.
    const planned = drift(project.dir, "app.plain");
    const said = await e2e.turri(project, ["drift", "app.plain"]);
    ctx.expect.soft(
      planned.flatMap((report) => (report.startOver !== undefined ? [{ module: report.module, requires: report.startOver.requires }] : [])),
      `readDrift does not say app has to start over on base: ${JSON.stringify(planned, null, 1).slice(0, 1500)}`,
    ).toEqual([{ module: "app", requires: ["base"] }]);
    ctx.expect.soft(said.output, "turri drift does not say app has to be regenerated from scratch on base").toMatch(/has to be regenerated from scratch on base\b/);
    const appBefore = hashes(project.dir, "app");
    const before = e2e.snapshot(project);
    // With no terminal to ask and no --start-over, the run stops before anything starts - so early that it records
    // nothing in the ledger: its run report, its exit code and the project say how it ended.
    const stopped = await e2e.regenerate(project, ["app.plain"], { startOver: false, happyPath: false });
    ctx.expect.soft(stopped.result.code, `with no terminal and no --start-over, the run went on:\n${tail(stopped.result.output)}`).toBe(1);
    ctx.expect.soft(stopped.report?.outcome.modules.map((module) => module.state), "the run report does not say a start over is needed").toContain("start_over_needed");
    ctx.expect.soft(stopped.result.output, "the run does not say how to start over").toContain("--start-over");
    ctx.expect.soft(hashes(project.dir, "app"), "app's codebase changed though it was not started over").toEqual(appBefore);
    ctx.expect.soft(uncommitted(project.dir, "app"), "app's codebase has changes nothing committed").toEqual([]);
    ctx.expect.soft(changedFiles(before, e2e.snapshot(project)), "files outside plain_modules/ and .turri/ changed").toEqual([]);
    await expectNothingRunning(ctx.expect, project, stopped.result.pid);

    const { outcome } = await e2e.regenerateAndCheck(project, ["app.plain"], CHAIN, { before: e2e.snapshot(project) });
    if (outcome === "completed") {
      const after = hashes(project.dir, "app");
      ctx.expect.soft(appBefore.filter((hash) => !after.includes(hash)), "started over, app's lineage lost what it had").toEqual([]);
    }
    e2e.expectWithinBudget();
  });
});
