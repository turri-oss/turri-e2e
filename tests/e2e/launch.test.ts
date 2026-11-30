import { existsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { describe, test } from "vitest";
import { tail } from "../../src/commands.ts";
import { useE2E, type E2E } from "../../src/e2e.ts";
import { expectNothingRunning, type Chain } from "../../src/invariants.ts";
import { launchOn, portGuidance, stopLaunch, type LaunchUnderWay } from "../../src/launch.ts";
import { answers, freePort, groupAlive, launchRecords, pidAlive } from "../../src/processes.ts";
import { changedFiles, snapshot, type Project } from "../../src/project.ts";
import { ledgerRunOf, runEntries } from "../../src/read.ts";
import { built } from "./shared.ts";

/**
 * `turri launch` exports the module's last commit to `dist/<module>` and has an agent start it on this machine, in the
 * foreground with the servers' output; Ctrl-C stops what it started (docs/launch.md). Parallel launches can want the same
 * port, and turri never takes one from another live turri: each launch here gets a free port of its own, through the
 * launch guidance - unless the test wants them to meet.
 */

const GREETER: Chain = { plainFile: "greeter.plain", modules: ["greeter"] };
const OUTSIDE = ["plain_modules", ".turri", "dist"];

/** The backend regenerated, ready to launch - or undefined when that run did not complete. */
const backend = (e2e: E2E) => built(e2e, { fixture: "backend", chain: GREETER });

/** Stopped with Ctrl-C, nothing of it is left: no record, no process it started, nothing at its port. */
async function expectStoppedClean(e2e: E2E, project: Project, launch: LaunchUnderWay, options: { portIsItsOwn?: boolean } = {}): Promise<void> {
  const expect = e2e.ctx.expect;
  const stopped = await stopLaunch(launch);
  expect.soft(stopped, "turri launch did not stop within 90 seconds of Ctrl-C").toBeDefined();
  for (const record of launch.records) {
    expect.soft(pidAlive(record.pid), `${record.name ?? record.pid}, which the launch started, still runs after Ctrl-C`).toBe(false);
    if (record.pgid !== undefined) expect.soft(groupAlive(record.pgid), `the process group of ${record.name ?? record.pid} still runs after Ctrl-C`).toBe(false);
  }
  if (options.portIsItsOwn !== false) expect.soft(await answers(`http://127.0.0.1:${launch.port}/health`), `something still answers on port ${launch.port} after Ctrl-C`).toBe(false);
  await expectNothingRunning(expect, project, launch.running.pid);
}

/** What the launch installed into the project is allowed (docs/launch.md); nothing that was there may change. */
async function expectOwnFilesKept(e2e: E2E, project: Project, before: Map<string, string>): Promise<void> {
  const changed = changedFiles(before, snapshot(project.dir, OUTSIDE));
  e2e.ctx.expect.soft(changed.filter((line) => !line.startsWith("added ")), "the launch changed or removed the project's own files").toEqual([]);
  const added = new Set(changed.filter((line) => line.startsWith("added ")).map((line) => line.slice("added ".length).split("/")[0]));
  if (added.size > 0) await e2e.ctx.annotate(`the launch installed into the project: ${[...added].join(", ")}`, "notice");
}

describe("turri launch", () => {
  test.concurrent("launches what is regenerated, and stopping it leaves nothing behind", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = await backend(e2e);
    if (project === undefined) return;
    const before = snapshot(project.dir, OUTSIDE);
    const launch = await launchOn(e2e, project, "greeter.plain", await freePort());
    ctx.expect.soft(launch.status, `the ledger never recorded the launch's end:\n${tail(launch.running.output())}`).toBeDefined();
    if (launch.status === "launched") {
      ctx.expect.soft(existsSync(join(project.dir, "dist", "greeter")), "launched, and dist/greeter is not there").toBe(true);
      ctx.expect.soft(launch.records.length, "launched, and nothing is recorded as running in .turri/launch/running/").toBeGreaterThan(0);
      ctx.expect.soft(launch.served, `launched, and nothing answers on port ${launch.port}`).toBe(true);
    } else if (launch.status !== undefined) {
      await ctx.annotate(`the launch ended ${launch.status} - stopping it is still checked:\n${tail(launch.running.output(), 10)}`, "notice");
    }
    await expectStoppedClean(e2e, project, launch);
    await expectOwnFilesKept(e2e, project, before);
    e2e.expectWithinBudget();
  });

  test.concurrent("a port another live turri's launch holds is never taken", async (ctx) => {
    const e2e = useE2E(ctx);
    const first = await backend(e2e);
    if (first === undefined) return;
    // A second project, the same code: two turris, each in its own project, wanting one port.
    const second = e2e.copy(first, "backend");
    const port = await freePort();
    const holding = await launchOn(e2e, first, "greeter.plain", port);
    if (holding.status !== "launched" || !holding.served) {
      await ctx.annotate(`the first launch did not come up (${holding.status}): nothing holds the port`, "notice");
      await expectStoppedClean(e2e, first, holding);
      return;
    }
    const wanting = await launchOn(e2e, second, "greeter.plain", port);
    ctx.expect.soft(wanting.status, `the second launch took the port another live turri's launch holds:\n${tail(wanting.running.output(), 15)}`).not.toBe("launched");
    for (const record of holding.records) ctx.expect.soft(pidAlive(record.pid), `the second launch stopped ${record.name ?? record.pid}, which another live turri started`).toBe(true);
    ctx.expect.soft(await answers(`http://127.0.0.1:${port}/health`), "the first launch no longer answers").toBe(true);
    // The port is the first launch's: it still answers there once the second has stopped.
    await expectStoppedClean(e2e, second, wanting, { portIsItsOwn: false });
    ctx.expect.soft(await answers(`http://127.0.0.1:${port}/health`), "stopping the second launch stopped the first").toBe(true);
    await expectStoppedClean(e2e, first, holding);
    e2e.expectWithinBudget();
  });

  test.concurrent("what a killed turri's launch left running is stopped by the next launch, and said", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = await backend(e2e);
    if (project === undefined) return;
    const port = await freePort();
    const killed = await launchOn(e2e, project, "greeter.plain", port);
    if (killed.status !== "launched" || !killed.served) {
      await ctx.annotate(`the launch did not come up (${killed.status}): nothing to leave behind`, "notice");
      await expectStoppedClean(e2e, project, killed);
      return;
    }
    // Killed outright, a turri stops nothing it started: its server holds the port, answering with its code.
    killed.running.signal("SIGKILL");
    await killed.ended;
    await sleep(5000);
    ctx.expect.soft(killed.records.every((record) => pidAlive(record.pid)), "the killed turri's launch was stopped by something other than the next launch").toBe(true);
    ctx.expect.soft(launchRecords(project.dir).length, "the killed turri's launch is no longer recorded as running").toBeGreaterThan(0);

    const next = await launchOn(e2e, project, "greeter.plain", port);
    const run = ledgerRunOf(project.dir, next.running.pid);
    const leftBehind = (run === undefined ? [] : runEntries(project.dir, run)).flatMap((entry) => (entry.kind === "launch.left-behind" ? entry.stopped.map((stopped) => stopped.pid) : []));
    for (const record of killed.records) {
      ctx.expect.soft(pidAlive(record.pid), `${record.name ?? record.pid}, which the killed turri's launch left, still runs`).toBe(false);
      ctx.expect.soft(leftBehind, `the ledger does not say ${record.pid} was stopped as left behind`).toContain(record.pid);
    }
    if (next.status === "launched") ctx.expect.soft(next.served, `the next launch does not answer on port ${port}`).toBe(true);
    await expectStoppedClean(e2e, project, next);
    e2e.expectWithinBudget();
  });

  test.concurrent("a module with nothing built is not launched: it says so, and starts nothing", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("backend");
    const before = snapshot(project.dir, []);
    const result = await e2e.turri(project, ["launch", "greeter.plain", "--guidance", portGuidance(await freePort())]);
    ctx.expect.soft(result.code, `a launch with nothing built exited 0:\n${tail(result.output, 10)}`).not.toBe(0);
    ctx.expect.soft(result.output, "the launch does not say nothing is built yet").toMatch(/[Nn]othing is built/);
    ctx.expect.soft(existsSync(join(project.dir, "dist")), "a launch with nothing built made dist/").toBe(false);
    ctx.expect.soft(changedFiles(before, snapshot(project.dir, [".turri"])), "a launch with nothing built changed the project").toEqual([]);
    await expectNothingRunning(ctx.expect, project, result.pid);
  });
});
