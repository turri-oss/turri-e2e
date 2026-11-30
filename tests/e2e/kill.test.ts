import { join } from "node:path";
import { describe, test } from "vitest";
import { useE2E } from "../../src/e2e.ts";
import { expectPromisesKept, type Chain } from "../../src/invariants.ts";
import { groupAlive, recordedGroups, waitUntil } from "../../src/processes.ts";
import { listFiles } from "../../src/project.ts";
import { ledgerRunOf, runEntries, uncommitted } from "../../src/read.ts";

const TALLY: Chain = { plainFile: "tally.plain", modules: ["tally"] };

describe("a turri killed outright", () => {
  test.concurrent("killed mid-pulse and started again: what it left is swept, and the run finishes", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli");
    const before = e2e.snapshot(project);
    const first = await e2e.startRegenerate(project, ["tally.plain"], { happyPath: false });
    let exited = false;
    void first.running.done.then(() => (exited = true));

    // Mid-pulse: a pulse started, and - best - a command of it running, its process group recorded. A pulse that runs no
    // command for three minutes after it started is killed all the same.
    let groups: number[] = [];
    let pulseStartedAt: number | undefined;
    await waitUntil(
      () => {
        if (exited) return true;
        const run = ledgerRunOf(project.dir, first.running.pid);
        if (run === undefined) return false;
        if (pulseStartedAt === undefined && runEntries(project.dir, run).some((entry) => entry.kind === "job.started")) pulseStartedAt = Date.now();
        if (pulseStartedAt === undefined) return false;
        groups = recordedGroups(first.running.pid) ?? [];
        return groups.length > 0 || Date.now() - pulseStartedAt > 3 * 60_000;
      },
      { timeoutMs: 30 * 60_000, everyMs: 250, signal: ctx.signal },
    );
    if (exited) {
      await ctx.annotate("the run ended before a pulse was under way: nothing to kill", "notice");
      return;
    }
    first.running.signal("SIGKILL");
    const killed = await first.ended;
    ctx.expect(killed.result.signal, "turri was not killed").toBe("SIGKILL");
    // Killed outright, it writes no last report: the one it wrote as it started, or as its last pulse ended, is left.
    ctx.expect.soft(killed.report?.outcome.status, "killed outright, the run report left is not one written while it ran").toBe("running");
    const leftHalfWritten = uncommitted(project.dir, "tally").length > 0;
    const killedPulses = new Set((killed.view?.pulses ?? []).map((pulse) => pulse.id));
    // A killed run's agents' logs are kept up to the moment it stopped, by design.
    const debugBefore = listFiles(join(project.dir, ".turri", "debug"));

    // Started again at once - whichever turri sweeps what was left, the watcher or the next start.
    const second = await e2e.regenerate(project, ["tally.plain"]);
    const outcome = await expectPromisesKept(ctx.expect, project, second, TALLY, { before, ignorePulses: killedPulses, debugBefore });

    ctx.expect.soft(groups.filter(groupAlive), "process groups the killed turri recorded still run").toEqual([]);
    ctx.expect.soft(recordedGroups(killed.result.pid), "the killed turri's record of its process groups is left").toBeUndefined();
    ctx.expect.soft(groupAlive(killed.result.pid), "something the killed turri started in its own process group still runs").toBe(false);
    if (leftHalfWritten) {
      ctx.expect.soft(
        second.entries.some((entry) => entry.kind === "history.reset" && entry.module === "tally"),
        "the killed pulse left half-written work, and the next run never put the module back to its last commit",
      ).toBe(true);
    }
    await e2e.judge(outcome, second);
    e2e.expectWithinBudget();
  });
});
