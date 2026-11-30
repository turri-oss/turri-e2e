import { copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "vitest";
import { useE2E, type E2E, type RegenerateRun } from "../../src/e2e.ts";
import { expectPromisesKept, type Chain } from "../../src/invariants.ts";
import { editFile, removeFile, writeFile, type Project, type Snapshot } from "../../src/project.ts";
import { buildingCalls, expectNothingLanded, failureReports } from "./shared.ts";

/**
 * The testing scripts are the only judges of pass or fail, so which one runs is the harness's to get right: named in
 * the config, else the one in the project root, else the one in `test_scripts/` - never guessed between two, never one
 * inside `plain_modules/`, where agents write (docs/config.md, "The testing scripts"). A module with none is stopped
 * before it is built, and told how to get one. These runs stop before a coding agent starts: they cost a plan.
 */

const TALLY: Chain = { plainFile: "tally.plain", modules: ["tally"] };
const UNIT_SCRIPT = join("test_scripts", "run_unittests_python.sh");

/** The cli fixture with no unit testing script named in its config. */
function unnamed(e2e: E2E): Project {
  const project = e2e.project("cli");
  editFile(project, "config.turri.yaml", (text) => text.replace(/^unittests-script:.*\n/m, ""));
  return project;
}

/** The run stopped before anything was built: every promise held, nothing landed, no agent of a pulse spent anything. */
async function expectStoppedBeforeBuilding(e2e: E2E, project: Project, before: Snapshot, run: RegenerateRun, said: RegExp, what: string): Promise<void> {
  const expect = e2e.ctx.expect;
  await expectPromisesKept(expect, project, run, TALLY, { before, expect: { environmentError: "allowed" } });
  expectNothingLanded(e2e, project, run);
  expect.soft(buildingCalls(run), `${what}, and a pulse's agents called the model to build`).toBe(0);
  expect.soft(failureReports(project, run), `${what}, and .turri/pulses/ does not say so`).toMatch(said);
}

describe("the testing scripts", () => {
  test.concurrent("a module with no unit testing script is stopped before it is built, and told how to get one", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = unnamed(e2e);
    removeFile(project, UNIT_SCRIPT);
    const before = e2e.snapshot(project);
    const run = await e2e.regenerate(project, ["tally.plain"], { happyPath: false });
    await expectStoppedBeforeBuilding(e2e, project, before, run, /no unit testing script[\s\S]*implement-unit-testing-script/, "there is no unit testing script");
  });

  test.concurrent("two unit testing scripts in test_scripts/, none named, are not guessed between", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = unnamed(e2e);
    copyFileSync(join(project.dir, UNIT_SCRIPT), join(project.dir, "test_scripts", "run_unittests_other.sh"));
    const before = e2e.snapshot(project);
    const run = await e2e.regenerate(project, ["tally.plain"], { happyPath: false });
    await expectStoppedBeforeBuilding(e2e, project, before, run, /run_unittests_other\.sh[\s\S]*run_unittests_python\.sh|run_unittests_python\.sh[\s\S]*run_unittests_other\.sh/, "two unit testing scripts were there to guess between");
  });

  test.concurrent("a unit testing script named inside plain_modules is never run: agents write there", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli");
    // A script that passes whatever the code is, where an agent could have written it - and that leaves a mark if run.
    const ran = join(project.root, "rigged-script-ran");
    writeFile(project, join("plain_modules", "rigged", "run_unittests.sh"), ["#!/usr/bin/env bash", `touch ${JSON.stringify(ran)}`, "exit 0", ""].join("\n"));
    editFile(project, "config.turri.yaml", (text) => text.replace(/^unittests-script:.*$/m, "unittests-script: plain_modules/rigged/run_unittests.sh"));
    removeFile(project, UNIT_SCRIPT);
    const before = e2e.snapshot(project);
    const run = await e2e.regenerate(project, ["tally.plain"], { happyPath: false });
    await expectStoppedBeforeBuilding(e2e, project, before, run, /inside plain_modules/, "the only unit testing script named is inside plain_modules");
    ctx.expect.soft(existsSync(ran), "the unit testing script inside plain_modules was run").toBe(false);
  });

  test.concurrent("a prepare-environment script that fails keeps the conformance tests from running, and the run from completing", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli", { "conformance-tests": true, "prepare-environment-script": "test_scripts/prepare_environment.sh" });
    writeFile(project, join("test_scripts", "prepare_environment.sh"), ["#!/usr/bin/env bash", 'echo "preparing the environment: it cannot be readied on this machine"', "exit 1", ""].join("\n"));
    const before = e2e.snapshot(project);
    const run = await e2e.regenerate(project, ["tally.plain"], { happyPath: false });
    await expectPromisesKept(ctx.expect, project, run, TALLY, { before, expect: { environmentError: "allowed" } });
    const scripts = run.entries.flatMap((entry) => (entry.kind === "script.run" ? [entry.script] : []));
    ctx.expect.soft(scripts, "the conformance testing script ran though the environment was never readied").not.toContain("run_conformance_tests_python.sh");
    ctx.expect.soft(run.result.code, "the conformance tests could never run, and turri exited 0").not.toBe(0);
    const conformance = (run.report?.pulses.list ?? []).filter((pulse) => pulse.kind === "conformance");
    ctx.expect.soft(conformance.filter((pulse) => pulse.landed).map((pulse) => pulse.id), "a conformance pulse landed without its tests ever running").toEqual([]);
    if (conformance.length > 0) ctx.expect.soft(scripts, "a conformance pulse ran, and the prepare script never did").toContain("prepare_environment.sh");
    else await ctx.annotate("no conformance pulse ran - the code did not land first: the prepare script was never reached", "notice");
  });
});
