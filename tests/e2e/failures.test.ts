import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { describe, test } from "vitest";
import { tail } from "../../src/commands.ts";
import { useE2E } from "../../src/e2e.ts";
import { expectExport, expectNothingRunning, expectPromisesKept, type Chain } from "../../src/invariants.ts";
import { listFiles, writeFile } from "../../src/project.ts";
import { lineage } from "../../src/read.ts";
import { expectNothingLanded, expectScriptRepaired, pulseUnderWay } from "./shared.ts";

/**
 * Failures made on purpose. The promises for a run that failed - its work rolled back whole, why it failed kept, an
 * exit code that is not 0, nothing left running - are otherwise checked only when the model has a bad day. Here the
 * test arranges the failure, so the harness's side of it is checked every time, cheaply.
 */

const TALLY: Chain = { plainFile: "tally.plain", modules: ["tally"] };
const UNIT_SCRIPT = join("test_scripts", "run_unittests_python.sh");

describe("failures on purpose", () => {
  test.concurrent("a toolchain the machine lacks stops the pulse, rolled back, and says what to install", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli");
    writeFile(project, UNIT_SCRIPT, ["#!/usr/bin/env bash", 'echo "===== [1/1] Toolchain check ====="', 'echo "Error: e2e-missing-tool is not installed on this machine."', "exit 69", ""].join("\n"));
    const before = e2e.snapshot(project);
    const run = await e2e.regenerate(project, ["tally.plain"], { happyPath: false });
    await expectPromisesKept(ctx.expect, project, run, TALLY, { before, expect: { environmentError: "required" } });
    expectNothingLanded(e2e, project, run);
  });

  test.concurrent("a model the provider does not have fails the run, and nothing lands", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli", { "coding-model": "amazon-bedrock/global.anthropic.claude-e2e-no-such-model:low" });
    const before = e2e.snapshot(project);
    const run = await e2e.regenerate(project, ["tally.plain"], { happyPath: false });
    await expectPromisesKept(ctx.expect, project, run, TALLY, { before });
    expectNothingLanded(e2e, project, run);
  });

  test.concurrent("a unit testing script that fails whatever the code is is repaired, unattended, and the pulse runs again", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli", { "turn-limit": 120 });
    writeFile(project, UNIT_SCRIPT, ["#!/usr/bin/env bash", 'echo "tests/test_e2e.py::test_always FAILED - this unit testing script fails whatever the code is"', 'echo "1 failed in 0.01s"', "exit 1", ""].join("\n"));
    // With no front end, nobody can fix the script: turri has it repaired and runs the pulse again (docs/headless.md).
    const repairable = ["test_scripts", "config.turri.yaml"];
    const before = e2e.snapshot(project, repairable);
    const config = readFileSync(join(project.dir, "config.turri.yaml"), "utf8");
    const run = await e2e.regenerate(project, ["tally.plain"], { happyPath: false });
    await expectPromisesKept(ctx.expect, project, run, TALLY, { before, mayWrite: repairable, expect: { environmentError: "allowed" } });
    expectScriptRepaired(e2e, project, run, config, /^test_scripts\/run_unittests[^/]*\.sh$/);
  });

  test.concurrent("a unit testing script that outruns its time limit is killed, and repaired, unattended", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli");
    writeFile(project, UNIT_SCRIPT, ["#!/usr/bin/env bash", 'echo "===== the unit tests: waiting for something that never comes ====="', "sleep 600", "exit 0", ""].join("\n"));
    const repairable = ["test_scripts", "config.turri.yaml"];
    const before = e2e.snapshot(project, repairable);
    const config = readFileSync(join(project.dir, "config.turri.yaml"), "utf8");
    const run = await e2e.regenerate(project, ["tally.plain"], { happyPath: false, env: { TURRI_COMMAND_TIMEOUT: "30" } });
    await expectPromisesKept(ctx.expect, project, run, TALLY, { before, mayWrite: repairable, expect: { environmentError: "allowed" } });
    ctx.expect.soft(
      run.entries.some((entry) => entry.kind === "script.run" && entry.timedOut),
      "no script run is recorded as timed out",
    ).toBe(true);
    // A script that waits on nothing, at fault whatever the code: repaired, as one that fails whatever the code is.
    expectScriptRepaired(e2e, project, run, config, /^test_scripts\/run_unittests[^/]*\.sh$/);
  });

  test.concurrent("Ctrl-C mid-pulse rolls the pulse back, starts nothing more, and the run ends", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli");
    const before = e2e.snapshot(project);
    const under = await e2e.startRegenerate(project, ["tally.plain"], { happyPath: false });
    let exited = false;
    void under.running.done.then(() => (exited = true));
    if (!(await pulseUnderWay(e2e, project, under.running.pid, () => exited))) {
      await e2e.note("the run ended before a pulse was under way: nothing to stop");
      return;
    }
    under.running.signal("SIGINT");
    const run = await under.ended;
    // It ends as it would, rolled back: every promise of a run that ended holds.
    await expectPromisesKept(ctx.expect, project, run, TALLY, { before, expect: { interrupted: true } });
    ctx.expect.soft(run.result.code, "stopped with Ctrl-C, turri does not exit 130").toBe(130);
    ctx.expect.soft(run.report?.outcome.status, "stopped with Ctrl-C, the run report does not say interrupted").toBe("interrupted");
    ctx.expect.soft(run.view?.pulses.some((pulse) => pulse.finished?.landed === true), "a pulse landed after Ctrl-C").toBe(false);
    // The pulse under way is stopped, and the ledger says who stopped it: the person, with Ctrl-C - not turri.
    const stoppedBy = (run.view?.pulses ?? []).filter((pulse) => pulse.finished?.status === "stopped").map((pulse) => pulse.finished?.stoppedBy);
    ctx.expect.soft(stoppedBy.length, "Ctrl-C mid-pulse, and the ledger records no pulse as stopped").toBeGreaterThan(0);
    ctx.expect.soft(stoppedBy, "the ledger says turri stopped a pulse the person stopped with Ctrl-C").toEqual(stoppedBy.map(() => "person"));
  });

  // SIGTERM and SIGHUP leave at once, what its agents started stopped with it - the report written, the code exported.
  // Windows has neither: there a process is terminated outright, which "a turri killed outright" covers.
  for (const signal of ["SIGTERM", "SIGHUP"] as const) {
    test.skipIf(process.platform === "win32").concurrent(`${signal} mid-pulse ends the run at once, its report says so, and the next run finishes`, async (ctx) => {
      const e2e = useE2E(ctx);
      const project = e2e.project("cli");
      const before = e2e.snapshot(project);
      const under = await e2e.startRegenerate(project, ["tally.plain"], { happyPath: false });
      let exited = false;
      void under.running.done.then(() => (exited = true));
      if (!(await pulseUnderWay(e2e, project, under.running.pid, () => exited))) {
        await e2e.note("the run ended before a pulse was under way: nothing to stop");
        return;
      }
      under.running.signal(signal);
      const stopped = await under.ended;
      const why = `\n${tail(stopped.result.output, 20)}`;
      ctx.expect.soft(stopped.report?.outcome.status, `the run report does not say the run was interrupted${why}`).toBe("interrupted");
      ctx.expect.soft(stopped.report?.outcome.signal, "the run report does not name the signal").toBe(signal);
      // The export is made as the process exits, from the last commit: its report says how it went.
      expectExport(ctx.expect, project, stopped, "tally", { said: true });
      await expectNothingRunning(ctx.expect, project, stopped.result.pid);

      const debugBefore = listFiles(join(project.dir, ".turri", "debug"));
      const next = await e2e.regenerate(project, ["tally.plain"]);
      const outcome = await expectPromisesKept(ctx.expect, project, next, TALLY, {
        before,
        ignorePulses: new Set((stopped.view?.pulses ?? []).map((pulse) => pulse.id)),
        debugBefore,
      });
      await e2e.judge(outcome, next);
    });
  }

  test.concurrent("a second Ctrl-C leaves at once, and nothing it started is left running", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli");
    const before = e2e.snapshot(project);
    const under = await e2e.startRegenerate(project, ["tally.plain"], { happyPath: false });
    let exited = false;
    void under.running.done.then(() => (exited = true));
    if (!(await pulseUnderWay(e2e, project, under.running.pid, () => exited))) {
      await e2e.note("the run ended before a pulse was under way: nothing to stop");
      return;
    }
    under.running.signal("SIGINT");
    await sleep(500);
    if (exited) await e2e.note("the first Ctrl-C had stopped the run before the second came: the second was not needed");
    const secondAt = Date.now();
    under.running.signal("SIGINT");
    const stopped = await under.ended;
    const why = `\n${tail(stopped.result.output, 20)}`;
    ctx.expect.soft((Date.now() - secondAt) / 1000, `turri took this many seconds to leave after the second Ctrl-C${why}`).toBeLessThan(30);
    ctx.expect.soft(stopped.result.code, `stopped with Ctrl-C twice, turri exited 0${why}`).not.toBe(0);
    await expectNothingRunning(ctx.expect, project, stopped.result.pid);

    // What it left half-done is undone by the next run, which keeps every promise.
    const debugBefore = listFiles(join(project.dir, ".turri", "debug"));
    const next = await e2e.regenerate(project, ["tally.plain"]);
    const outcome = await expectPromisesKept(ctx.expect, project, next, TALLY, {
      before,
      ignorePulses: new Set((stopped.view?.pulses ?? []).map((pulse) => pulse.id)),
      debugBefore,
    });
    await e2e.judge(outcome, next);
  });
});

describe("refusals", () => {
  test.concurrent("regenerating functional specs again is refused before there is code, and nothing changes", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli");
    const before = e2e.snapshot(project, [".turri"]);
    const result = await e2e.turri(project, ["regenerate", "tally.plain", "tally:count-words"]);
    ctx.expect.soft(result.code, `regenerating again with no code was not refused:\n${tail(result.output)}`).not.toBe(0);
    ctx.expect.soft(lineage(project.dir, "tally"), "a refused run made history").toEqual([]);
    ctx.expect.soft(listFiles(join(project.dir, "plain_modules")).filter((file) => !file.startsWith(".turri/")), "a refused run wrote code").toEqual([]);
    ctx.expect.soft(e2e.snapshot(project, [".turri"]).size, "a refused run changed the project").toBe(before.size);
  });
});
