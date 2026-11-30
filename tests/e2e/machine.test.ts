import { describe, test } from "vitest";
import { useE2E, type E2E, type RegenerateUnderWay } from "../../src/e2e.ts";
import { expectPromisesKept, type Chain } from "../../src/invariants.ts";
import { groupAlive, recordedGroups, waitUntil } from "../../src/processes.ts";
import type { Project } from "../../src/project.ts";
import { ledgerRunOf, runEntries } from "../../src/read.ts";
import { TALLY } from "./shared.ts";

/**
 * Several turris on one machine share `$TMPDIR/turri-groups/`: each records its process groups there, a watcher beside
 * it kills them when it is killed outright, and every turri sweeps, as it starts, the groups of one that died. None may
 * ever stop another's (docs/sandbox.md).
 */

const HELLO: Chain = { plainFile: "hello.plain", modules: ["hello"] };

/** Once the run has a pulse whose agents are calling the model. */
async function underWay(e2e: E2E, project: Project, run: RegenerateUnderWay): Promise<boolean> {
  let exited = false;
  void run.running.done.then(() => (exited = true));
  await waitUntil(
    () => {
      if (exited) return true;
      const id = ledgerRunOf(project.dir, run.running.pid);
      return id !== undefined && runEntries(project.dir, id).some((entry) => entry.kind === "model.call" && entry.job !== undefined);
    },
    { timeoutMs: 20 * 60_000, everyMs: 500, signal: e2e.ctx.signal },
  );
  return !exited;
}

describe("several turris on one machine", () => {
  test.concurrent("one killed outright, and another started, while a third runs: the running one's processes are left alone", async (ctx) => {
    const e2e = useE2E(ctx);
    const steady = e2e.project("cli");
    const doomed = e2e.project("cli");
    const late = e2e.project("hello");
    const steadyBefore = e2e.snapshot(steady);
    const lateBefore = e2e.snapshot(late);

    const steadyRun = await e2e.startRegenerate(steady, ["tally.plain"]);
    const doomedRun = await e2e.startRegenerate(doomed, ["tally.plain"], { happyPath: false });
    const both = (await underWay(e2e, steady, steadyRun)) && (await underWay(e2e, doomed, doomedRun));
    if (!both) {
      await ctx.annotate("a run ended before both were under way: nothing to kill beside the other", "notice");
      doomedRun.running.killGroup();
      await Promise.all([steadyRun.ended, doomedRun.ended]);
      return;
    }

    // Killed outright: its watcher kills its groups. Then a turri starts, and sweeps what dead turris left.
    const doomedGroups = recordedGroups(doomedRun.running.pid) ?? [];
    const killedAt = Date.now();
    doomedRun.running.signal("SIGKILL");
    await doomedRun.ended;
    const lateRun = await e2e.startRegenerate(late, ["hello.plain"]);

    const [steadyEnded, lateEnded] = await Promise.all([steadyRun.ended, lateRun.ended]);
    // The running turri's script runs around the kill and the sweep were never killed from outside - SIGKILL is exit 137.
    const killedScripts = steadyEnded.entries.filter(
      (entry) => entry.kind === "script.run" && !entry.timedOut && (entry.exit === 137 || entry.exit === -9) && Math.abs(Date.parse(entry.ts) - killedAt) < 5 * 60_000,
    );
    ctx.expect.soft(killedScripts.map((entry) => (entry.kind === "script.run" ? entry.script : "")), "the running turri's testing scripts were killed around the kill and the sweep").toEqual([]);
    const steadyOutcome = await expectPromisesKept(ctx.expect, steady, steadyEnded, TALLY, { before: steadyBefore });
    const lateOutcome = await expectPromisesKept(ctx.expect, late, lateEnded, HELLO, { before: lateBefore });
    ctx.expect.soft(doomedGroups.filter(groupAlive), "the killed turri's process groups still run").toEqual([]);
    await e2e.judge(steadyOutcome, steadyEnded);
    await e2e.judge(lateOutcome, lateEnded);
    e2e.expectWithinBudget();
  });
});
