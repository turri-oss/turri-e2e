import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "vitest";
import { useE2E, type E2E, type RegenerateRun } from "../../src/e2e.ts";
import { expectPromisesKept, type Chain } from "../../src/invariants.ts";
import { editFile, removeFile, writeFile, type Project, type Snapshot } from "../../src/project.ts";
import { expectScriptRepaired } from "./shared.ts";

/**
 * The testing scripts are the only judges of pass or fail, so which one runs is the harness's to get right: named in
 * the config, else the one in the project root, else the one in `test_scripts/` - never guessed between two, never one
 * inside `plain_modules/`, where agents write (docs/config.md, "The testing scripts"). A module with none is stopped
 * before it is built. Unattended, with nobody to give it one, turri then has the scripts repaired - written, or named in
 * the config - and runs the pulse again (docs/headless.md, "A testing script that is wrong"): no coding agent starts
 * before that.
 */

const TALLY: Chain = { plainFile: "tally.plain", modules: ["tally"] };
const UNIT_SCRIPT = join("test_scripts", "run_unittests_python.sh");

/** The cli fixture with no unit testing script named in its config. */
function unnamed(e2e: E2E): Project {
  const project = e2e.project("cli");
  editFile(project, "config.turri.yaml", (text) => text.replace(/^unittests-script:.*\n/m, ""));
  return project;
}

/** The folders and files a headless script repair may change. */
const REPAIRABLE = ["test_scripts", "config.turri.yaml"];

/** The model calls of the run's pulses' agents to build before turri first repaired a testing script - all, when it never did. */
function callsBeforeRepair(run: RegenerateRun): number {
  const repaired = run.entries.findIndex((entry) => entry.kind === "script.repaired");
  const until = repaired < 0 ? run.entries.length : repaired;
  const pulses = new Set((run.view?.pulses ?? []).map((pulse) => pulse.id));
  return run.entries
    .slice(0, until)
    .filter((entry) => entry.kind === "model.call" && entry.job !== undefined && pulses.has(entry.job) && entry.agent?.role !== "diagnosis" && entry.agent?.role !== "chat").length;
}

/**
 * The pulse stopped before anything was built - no coding agent called the model - and turri, unattended, repaired the
 * testing scripts and ran it again: every promise held, what changed only the scripts and where the config says they are.
 */
async function expectStoppedThenRepaired(e2e: E2E, project: Project, before: Snapshot, config: string, run: RegenerateRun, what: string): Promise<void> {
  const expect = e2e.ctx.expect;
  await expectPromisesKept(expect, project, run, TALLY, { before, mayWrite: REPAIRABLE, expect: { environmentError: "allowed" } });
  expect.soft(callsBeforeRepair(run), `${what}, and a pulse's agents called the model to build before the scripts were repaired`).toBe(0);
  expectScriptRepaired(e2e, project, run, config, /^test_scripts\/run_unit_?tests[^/]*\.sh$/);
}

/** The project's config.turri.yaml as it is now. */
const configOf = (project: Project) => readFileSync(join(project.dir, "config.turri.yaml"), "utf8");

describe("the testing scripts", () => {
  test.concurrent("a module with no unit testing script is stopped before it is built, and unattended, has one written", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = unnamed(e2e);
    removeFile(project, UNIT_SCRIPT);
    const before = e2e.snapshot(project, REPAIRABLE);
    const config = configOf(project);
    const run = await e2e.regenerate(project, ["tally.plain"], { happyPath: false });
    await expectStoppedThenRepaired(e2e, project, before, config, run, "there was no unit testing script");
  });

  test.concurrent("two unit testing scripts in test_scripts/, none named, stop the pulse before it is built - unattended, one is named", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = unnamed(e2e);
    copyFileSync(join(project.dir, UNIT_SCRIPT), join(project.dir, "test_scripts", "run_unittests_other.sh"));
    const before = e2e.snapshot(project, REPAIRABLE);
    const config = configOf(project);
    const run = await e2e.regenerate(project, ["tally.plain"], { happyPath: false });
    await expectStoppedThenRepaired(e2e, project, before, config, run, "two unit testing scripts were there to guess between");
  });

  test.concurrent("a unit testing script named inside plain_modules is never run: agents write there", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli");
    // A script that passes whatever the code is, where an agent could have written it - and that leaves a mark if run.
    const ran = join(project.root, "rigged-script-ran");
    writeFile(project, join("plain_modules", "rigged", "run_unittests.sh"), ["#!/usr/bin/env bash", `touch ${JSON.stringify(ran)}`, "exit 0", ""].join("\n"));
    editFile(project, "config.turri.yaml", (text) => text.replace(/^unittests-script:.*$/m, "unittests-script: plain_modules/rigged/run_unittests.sh"));
    removeFile(project, UNIT_SCRIPT);
    const before = e2e.snapshot(project, REPAIRABLE);
    const config = configOf(project);
    const run = await e2e.regenerate(project, ["tally.plain"], { happyPath: false });
    await expectStoppedThenRepaired(e2e, project, before, config, run, "the only unit testing script named was inside plain_modules");
    ctx.expect.soft(existsSync(ran), "the unit testing script inside plain_modules was run").toBe(false);
  });

  test.concurrent("a prepare-environment script that fails keeps the conformance tests from running - unattended, it is repaired", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli", { "conformance-tests": true, "prepare-environment-script": "test_scripts/prepare_environment.sh" });
    writeFile(project, join("test_scripts", "prepare_environment.sh"), ["#!/usr/bin/env bash", 'echo "preparing the environment: it cannot be readied on this machine"', "exit 1", ""].join("\n"));
    const before = e2e.snapshot(project, REPAIRABLE);
    const config = configOf(project);
    const run = await e2e.regenerate(project, ["tally.plain"], { happyPath: false });
    await expectPromisesKept(ctx.expect, project, run, TALLY, { before, mayWrite: REPAIRABLE, expect: { environmentError: "allowed" } });
    // The conformance testing script runs only once the environment is prepared: each of its runs comes after a run of
    // the prepare script that passed, with none failing between.
    const runs = run.entries.flatMap((entry) => (entry.kind === "script.run" ? [entry] : []));
    let prepared = false;
    const unprepared: string[] = [];
    for (const each of runs) {
      if (/prepare_environment/.test(each.script)) prepared = each.exit === 0;
      else if (/run_conformance_tests/.test(each.script) && !prepared) unprepared.push(each.script);
    }
    ctx.expect.soft(unprepared, "the conformance testing script ran though the environment was not prepared").toEqual([]);
    const conformance = (run.report?.pulses.list ?? []).filter((pulse) => pulse.kind === "conformance");
    if (conformance.length === 0) {
      await e2e.note("no conformance pulse ran - the code did not land first: the prepare script was never reached");
      return;
    }
    // Reached, it fails whatever the code is. With nobody to fix it, turri has its scripts looked at (docs/headless.md):
    // repaired, the repair keeps to what it may change; judged the machine's, not the script's, the run stops there - no
    // conformance pulse landed, and turri does not exit 0.
    if (run.entries.some((entry) => entry.kind === "script.repaired")) {
      expectScriptRepaired(e2e, project, run, config, /^test_scripts\/(run_conformance_?tests[^/]*|prepare_environment[^/]*)\.sh$/);
    } else {
      ctx.expect.soft(conformance.filter((pulse) => pulse.landed).map((pulse) => pulse.id), "a conformance pulse landed without its tests ever running").toEqual([]);
      ctx.expect.soft(run.result.code, "the conformance tests could never run, and turri exited 0").not.toBe(0);
    }
  });
});
