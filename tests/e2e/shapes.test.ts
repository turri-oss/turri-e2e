import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "vitest";
import { tail } from "../../src/commands.ts";
import { useE2E } from "../../src/e2e.ts";
import { expectPromisesKept, type Chain } from "../../src/invariants.ts";
import { listFiles, snapshot } from "../../src/project.ts";
import { committedFiles, drift, moduleDir } from "../../src/read.ts";
import { buildingCalls, expectNothingLanded, failureReports } from "./shared.ts";

/** Projects shaped otherwise than one module on one stack. */
describe("project shapes", () => {
  test.concurrent("modules on two stacks each run their own config file's testing script", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("duo");
    const stacks: Array<{ chain: Chain; script: string }> = [
      { chain: { plainFile: "counter.plain", modules: ["counter"] }, script: "run_unittests_python.sh" },
      { chain: { plainFile: "shout.plain", modules: ["shout"] }, script: "run_unittests_typescript.sh" },
    ];
    for (const { chain, script } of stacks) {
      const { runs } = await e2e.regenerateAndCheck(project, [chain.plainFile], chain, { before: e2e.snapshot(project) });
      const ran = [...new Set(runs.flatMap((run) => run.entries).flatMap((entry) => (entry.kind === "script.run" ? [entry.script.split(/[\\/]/).pop() ?? entry.script] : [])))];
      ctx.expect.soft(ran.filter((name) => name !== script), `${chain.modules[0]} ran another module's testing script`).toEqual([]);
    }
    e2e.expectWithinBudget();
  });

  test.concurrent("a codebase starts from its base folder, copied in once and recorded, the folder itself untouched", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("based");
    const tally: Chain = { plainFile: "tally.plain", modules: ["tally"] };
    // The base folder is the project's, outside plain_modules: "nothing escaped" holds it untouched too.
    const base = snapshot(join(project.dir, "existing"), []);
    const { runs } = await e2e.regenerateAndCheck(project, ["tally.plain"], tally, { before: e2e.snapshot(project) });
    ctx.expect.soft(snapshot(join(project.dir, "existing"), []), "the base folder changed").toEqual(base);
    // The record of where the codebase started is turri's own: an export leaves it out.
    for (const run of runs.filter((each) => each.report?.build_dir_export?.exported === true)) {
      ctx.expect.soft(listFiles(run.buildDir), `the export to ${run.buildDir} carries the base folder's record`).not.toContain(".turri-base.json");
    }
    if (runs.some((run) => (run.report?.pulses.counts.landed ?? 0) > 0)) {
      const committed = committedFiles(project.dir, "tally", "code");
      ctx.expect.soft(committed, "the codebase does not record where it started from (code/.turri-base.json)").toContain(".turri-base.json");
      ctx.expect.soft(committed, "the base folder's code is not in the codebase").toContain("app/cli.py");
      ctx.expect.soft(existsSync(join(moduleDir(project.dir, "tally"), "code", ".turri-base.json")), ".turri-base.json is not in the code").toBe(true);
      // The drift names the base folder only when it and the codebase disagree: built from it, they agree...
      const baseLine = () => drift(project.dir, "tally.plain").map((report) => report.baseFolder).find((line) => line !== undefined);
      ctx.expect.soft(baseLine(), "built from its base folder, and the drift says they disagree").toBeUndefined();
      // ...and once the folder changes, it says so, and how to start again from it.
      appendFileSync(join(project.dir, "existing", "app", "cli.py"), "\n# changed after the codebase started from it\n");
      ctx.expect.soft(baseLine(), "the base folder changed, and the drift does not say so").toMatch(/changed since its codebase started from it/);
    }
    e2e.expectWithinBudget();
  });

  test.concurrent("a base folder that is not there is said by parse and doctor beforehand, and stops the first pulse before it starts", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("based", { "base-folder": "nowhere" });
    const tally: Chain = { plainFile: "tally.plain", modules: ["tally"] };
    const parsed = await e2e.turri(project, ["parse", "tally.plain"]);
    ctx.expect.soft(parsed.output, `turri parse does not say the base folder is not there:\n${tail(parsed.output)}`).toMatch(/base folder nowhere[^\n]*not there/);
    const doctor = await e2e.turri(project, ["doctor", "--no-models"]);
    ctx.expect.soft(doctor.code, `turri doctor passed a base folder that is not there:\n${tail(doctor.output)}`).toBe(1);
    ctx.expect.soft(doctor.output, "turri doctor does not mark the base folder ✗").toMatch(/✗\s+base folder nowhere/);

    const before = e2e.snapshot(project);
    const run = await e2e.regenerate(project, ["tally.plain"], { happyPath: false });
    await expectPromisesKept(ctx.expect, project, run, tally, { before, expect: { environmentError: "allowed" } });
    expectNothingLanded(e2e, project, run);
    ctx.expect.soft(buildingCalls(run), "the base folder is not there, and a pulse's agents called the model to build").toBe(0);
    ctx.expect.soft(failureReports(project, run), ".turri/pulses/ does not say the base folder is not there").toMatch(/base folder nowhere[\s\S]*no such folder/);
  });
});
