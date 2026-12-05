import { existsSync, readFileSync } from "node:fs";
import { describe, test } from "vitest";
import { runCommand, tail } from "../../src/commands.ts";
import { useE2E } from "../../src/e2e.ts";
import { expectPromisesKept, type Chain } from "../../src/invariants.ts";
import { waitUntil } from "../../src/processes.ts";
import { drift, lineage, regenerated } from "../../src/read.ts";
import { built, TALLY } from "./shared.ts";

const HELLO: Chain = { plainFile: "hello.plain", modules: ["hello"] };

describe("turri regenerate", () => {
  test.concurrent("regenerates a small module, and keeps every promise however the run ends", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli");
    const { runs } = await e2e.regenerateAndCheck(project, ["tally.plain"], { plainFile: "tally.plain", modules: ["tally"] }, { before: e2e.snapshot(project) });
    // The fixture has conformance tests off: none are planned, nor said to be, though its functional specs have scenarios.
    for (const run of runs) ctx.expect.soft(run.result.output, "with conformance off, turri regenerate says conformance tests are planned").not.toMatch(/conformance tests[^\n]*planned once the code is built/);
    e2e.expectWithinBudget();
  });

  test.concurrent("regenerates a chain of two modules, the one below first", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("chain");
    const { outcome, runs } = await e2e.regenerateAndCheck(project, ["app.plain"], { plainFile: "app.plain", modules: ["base", "app"] }, { before: e2e.snapshot(project) });

    // Bottom first: base's first pulse starts before app's.
    const started = runs
      .flatMap((run) => run.view?.pulses ?? [])
      .filter((pulse) => pulse.started !== undefined)
      .sort((a, b) => a.started!.ts.localeCompare(b.started!.ts) || a.started!.seq - b.started!.seq);
    const first = (module: string) => started.findIndex((pulse) => pulse.queued?.module === module);
    if (first("base") !== -1 && first("app") !== -1) ctx.expect.soft(first("base"), "app's first pulse started before base's").toBeLessThan(first("app"));
    if (outcome === "completed") {
      ctx.expect.soft(first("base"), "the chain completed, and base had no pulse").not.toBe(-1);
      ctx.expect.soft(regenerated(drift(project.dir, "base.plain")), "the chain completed, and base has drifted from its spec").toBe(true);
    }
    e2e.expectWithinBudget();
  });

  test.concurrent("regenerates code that runs: hello prints exactly hello", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("hello");
    const { outcome, runs } = await e2e.regenerateAndCheck(project, ["hello.plain"], { plainFile: "hello.plain", modules: ["hello"] }, { before: e2e.snapshot(project) });
    if (outcome === "completed") {
      // The code the run exported - its last commit - run as stdlib/cli/python-argparse installs it.
      const build = runs.at(-1)!.buildDir;
      const ran = await runCommand("uv", ["run", "--quiet", "--project", build, "hello"], {
        cwd: project.root,
        env: { ...process.env, UV_PYTHON_DOWNLOADS: "never" },
        log: `${project.root}/hello.log`,
        timeoutMs: 5 * 60_000,
      });
      ctx.expect.soft(ran.code, `hello exited ${ran.code}:\n${tail(ran.output)}`).toBe(0);
      // Python writes its lines on Windows as Windows ends them, \r\n.
      ctx.expect.soft(ran.stdout.replaceAll("\r\n", "\n"), "hello printed something other than exactly hello").toBe("hello\n");
    }
    e2e.expectWithinBudget();
  });

  test.concurrent("run again over code that is built, it does nothing: no pulse, no commit, no model call, exit 0", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = await built(e2e);
    if (project === undefined) return;
    const history = lineage(project.dir, "tally").map((commit) => commit.hash);
    const { outcome, runs } = await e2e.regenerateAndCheck(project, ["tally.plain"], TALLY, { before: e2e.snapshot(project) });
    ctx.expect.soft(outcome, "built, and run again it did not complete").toBe("completed");
    ctx.expect.soft(runs[0]?.report?.pulses.counts.total, "built, and run again it ran pulses").toBe(0);
    ctx.expect.soft(runs[0]?.report?.usage.total.llm_calls, "built, and run again it called a model").toBe(0);
    ctx.expect.soft(lineage(project.dir, "tally").map((commit) => commit.hash), "built, and run again it made history").toEqual(history);

    // What the command line says of it is what the core reads: nothing left, and the lineage commit by commit.
    const drifted = await e2e.turri(project, ["drift", "tally.plain"]);
    ctx.expect.soft(drifted.output, "turri drift does not say the module is fully regenerated").toContain("Fully regenerated");
    const listed = await e2e.turri(project, ["lineage", "tally"]);
    const shown = listed.output.split("\n").flatMap((line) => /^([0-9a-f]{7,})\s/.exec(line)?.[1] ?? []);
    ctx.expect.soft(shown, `turri lineage does not list the commits the module's history has:\n${tail(listed.output)}`).toEqual(history.map((hash) => hash.slice(0, shown[0]?.length ?? 7)));
    e2e.expectWithinBudget();
  });

  test.concurrent("the run report is there from the start, says running while the run runs, and is never half-written", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("hello");
    const before = e2e.snapshot(project);
    const under = await e2e.startRegenerate(project, ["hello.plain"]);
    let exited = false;
    void under.running.done.then(() => (exited = true));
    // Read as a CI job polling it would: every read whole JSON, each a run still running until the last.
    const statuses: string[] = [];
    const torn: string[] = [];
    await waitUntil(
      () => {
        if (existsSync(under.reportFile)) {
          const text = readFileSync(under.reportFile, "utf8");
          try {
            const report = JSON.parse(text) as { outcome?: { status?: string; exit_code?: number | null } };
            const status = report.outcome?.status ?? "none";
            if (statuses.at(-1) !== status) statuses.push(status);
            if (status === "running" && report.outcome?.exit_code !== null) torn.push(`a report says running with exit code ${report.outcome?.exit_code}`);
          } catch {
            torn.push(text.slice(-200));
          }
        }
        return exited;
      },
      { timeoutMs: 80 * 60_000, everyMs: 100, signal: ctx.signal },
    );
    const run = await under.ended;
    const outcome = await expectPromisesKept(ctx.expect, project, run, HELLO, { before });
    ctx.expect.soft(torn, "a read of the run report found it half-written, or contradicting itself").toEqual([]);
    ctx.expect.soft(statuses[0], "the first run report read while turri ran does not say running").toBe("running");
    ctx.expect.soft(statuses.slice(0, -1).filter((status) => status !== "running"), "the run report said the run ended, then running again").toEqual([]);
    await e2e.judge(outcome, run);
    e2e.expectWithinBudget();
  });
});
