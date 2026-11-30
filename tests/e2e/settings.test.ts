import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "vitest";
import { useE2E } from "../../src/e2e.ts";
import { listFiles, snapshot, type Project } from "../../src/project.ts";
import { settings } from "../../src/settings.ts";
import { TALLY } from "./shared.ts";

/**
 * The same small module, built under the settings a person or a CI job changes: what the config and the command line
 * say is what the run does. Each run keeps every promise; each test checks what its setting promises on top.
 */

const BOGUS = "amazon-bedrock/global.anthropic.claude-e2e-no-such-model:low";
/** A model as `provider/id`, without how hard it thinks. */
const idOf = (model: string) => model.replace(/:[a-z]+$/, "");

/** The flags that give a run the suite's models, as a CI job without a config of its own would. */
function modelFlags(): string[] {
  return [
    "--harness-model",
    settings.harnessModel,
    "--coding-model",
    settings.codingModel,
    ...(settings.judgeModel !== undefined ? ["--judge-model", settings.judgeModel] : []),
    "--review",
    String(settings.review),
  ];
}

describe("settings", () => {
  test.concurrent("the models given on the command line are the ones the agents run on, over the config's", async (ctx) => {
    const e2e = useE2E(ctx);
    // The config names models the provider does not have: a run that read them instead of the flags could not build.
    const project = e2e.project("cli", { "harness-model": BOGUS, "coding-model": BOGUS });
    const { runs } = await e2e.regenerateAndCheck(project, ["tally.plain", ...modelFlags()], TALLY, { before: e2e.snapshot(project) });
    for (const run of runs) {
      const models = run.report?.models;
      ctx.expect.soft(models?.coding?.model, "the run report's coding model is not the one given on the command line").toBe(idOf(settings.codingModel));
      ctx.expect.soft(models?.harness?.model, "the run report's harness model is not the one given on the command line").toBe(idOf(settings.harnessModel));
      const observed = Object.entries(models?.observed ?? {});
      ctx.expect.soft(observed.filter(([, used]) => used.some((model) => model.includes("e2e-no-such-model"))).map(([role]) => role), "roles that ran on the config's model, not the command line's").toEqual([]);
      const coding = models?.observed?.coding ?? [];
      ctx.expect.soft(coding.map(idOf), "the coding agents ran on another model than the one given").toEqual(coding.map(() => idOf(settings.codingModel)));
    }
    e2e.expectWithinBudget();
  });

  test.concurrent("a project with only the old config.yaml is built by it, another tool's keys ignored, and it is left as it is", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli");
    // The settings as an older project has them: config.yaml, no models in it, the unit testing script where only the
    // config names it - and keys of another tool's.
    const old = readFileSync(join(project.dir, "config.turri.yaml"), "utf8")
      .split("\n")
      .filter((line) => !/^(harness-model|coding-model|judge-model|review):/.test(line))
      .map((line) => line.replace(/^unittests-script:.*$/, "unittests-script: checks/unit_tests.sh"))
      .join("\n");
    writeFileSync(join(project.dir, "config.yaml"), `${old.trimEnd()}\nverbose: true\napi: https://example.invalid/v1\n`);
    rmSync(join(project.dir, "config.turri.yaml"));
    mkdirSync(join(project.dir, "checks"));
    renameSync(join(project.dir, "test_scripts", "run_unittests_python.sh"), join(project.dir, "checks", "unit_tests.sh"));

    // Nothing escaped holds config.yaml as it was, and no config.turri.yaml written beside it.
    const { runs } = await e2e.regenerateAndCheck(project, ["tally.plain", ...modelFlags()], TALLY, { before: e2e.snapshot(project) });
    const scripts = new Set(runs.flatMap((run) => run.entries).flatMap((entry) => (entry.kind === "script.run" ? [entry.script] : [])));
    if (runs.some((run) => run.view?.pulses.some((pulse) => pulse.started !== undefined))) {
      ctx.expect.soft([...scripts], "the unit testing script config.yaml names never ran").toContain("unit_tests.sh");
    }
    e2e.expectWithinBudget();
  });

  test.concurrent("testing-scripts-run-on: copy runs every testing script on a fresh copy, and clears the copies away", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli", { "testing-scripts-run-on": "copy" });
    const { runs } = await e2e.regenerateAndCheck(project, ["tally.plain"], TALLY, { before: e2e.snapshot(project) });
    const ran = runs.flatMap((run) => run.entries).flatMap((entry) => (entry.kind === "script.run" ? [entry] : []));
    ctx.expect.soft(ran.filter((entry) => entry.inPlace).map((entry) => entry.script), "testing scripts ran in place, with testing-scripts-run-on: copy").toEqual([]);
    ctx.expect.soft(listFiles(join(project.dir, "plain_modules", ".turri", "scripts")), "the copies the testing scripts ran on are left").toEqual([]);
    e2e.expectWithinBudget();
  });

  test.concurrent("max-specs-per-pulse: 1 gives every functional spec a pulse of its own", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli", { "max-specs-per-pulse": 1 });
    const { outcome, runs } = await e2e.regenerateAndCheck(project, ["tally.plain"], TALLY, { before: e2e.snapshot(project) });
    for (const run of runs) {
      const code = new Set((run.report?.pulses.list ?? []).filter((pulse) => pulse.kind === "code").map((pulse) => pulse.id));
      for (const pulse of (run.view?.pulses ?? []).filter((each) => code.has(each.id))) {
        const cases = pulse.queued?.cases;
        const specs = (cases?.add.length ?? 0) + (cases?.patch.length ?? 0) + (cases?.again.length ?? 0);
        ctx.expect.soft(specs, `pulse ${pulse.id} (${pulse.queued?.title ?? ""}) regenerates ${specs} functional specs, with max-specs-per-pulse: 1`).toBeLessThanOrEqual(1);
      }
    }
    if (outcome === "completed") {
      const adding = runs.flatMap((run) => run.view?.pulses ?? []).filter((pulse) => (pulse.queued?.cases?.add.length ?? 0) > 0);
      ctx.expect.soft(adding.length, "two functional specs, and fewer than two pulses added them").toBeGreaterThanOrEqual(2);
    }
    e2e.expectWithinBudget();
  });

  test.concurrent("debug: true keeps every pulse's log and its agents' logs, and the run report points at them", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli", { debug: true });
    // The promises of a run in debug mode: what it otherwise cleans up is kept - checked by the invariants with debug set.
    const { runs } = await e2e.regenerateAndCheck(project, ["tally.plain"], TALLY, { before: e2e.snapshot(project), debug: true });
    if (runs.some((run) => run.view?.pulses.some((pulse) => pulse.started !== undefined))) {
      ctx.expect.soft(listFiles(join(project.dir, ".turri", "jobs")).length, "pulses ran in debug mode, and .turri/jobs holds no pulse's log").toBeGreaterThan(0);
    }
    e2e.expectWithinBudget();
  });

  test.concurrent("with no file named, turri regenerate builds the module config.turri.yaml names", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli");
    await e2e.regenerateAndCheck(project, [], TALLY, { before: e2e.snapshot(project) });
    e2e.expectWithinBudget();
  });

  test.concurrent("a project in a folder below is found from the folder above: its config read, its code built there", async (ctx) => {
    const e2e = useE2E(ctx);
    const outer = e2e.project("cli");
    // The project's ***plain, config and scripts in plain/, as a project that keeps its ***plain apart has them.
    mkdirSync(join(outer.dir, "plain"));
    for (const entry of readdirSync(outer.dir).filter((name) => name !== "plain")) renameSync(join(outer.dir, entry), join(outer.dir, "plain", entry));
    const project: Project = { ...outer, dir: join(outer.dir, "plain") };
    const outside = snapshot(outer.dir, ["plain"]);

    // Every model call is in the project's own ledger - checked against the run report by every run - the planner's too,
    // made on the harness model; and nothing, no .turri/, in the folder turri was started in.
    const { runs } = await e2e.regenerateAndCheck(project, ["plain/tally.plain"], TALLY, { before: e2e.snapshot(project) }, { cwd: outer.dir });
    const planner = runs.flatMap((run) => run.entries).flatMap((entry) => (entry.kind === "model.call" && entry.agent?.role === "planner" ? [entry.agent.model ?? "no model"] : []));
    if (runs.some((run) => (run.report?.pulses.counts.total ?? 0) > 0)) ctx.expect.soft(planner.length, "pulses ran, and the project's ledger holds no model call of the planner's").toBeGreaterThan(0);
    ctx.expect.soft(planner.map(idOf), "the planner ran on another model than the harness model").toEqual(planner.map(() => idOf(settings.harnessModel)));
    ctx.expect.soft(readdirSync(outer.dir), "turri, run from the folder above the project, wrote there").toEqual(["plain"]);
    ctx.expect.soft(snapshot(outer.dir, ["plain"]), "the folder turri ran in changed").toEqual(outside);
    e2e.expectWithinBudget();
  });
});
