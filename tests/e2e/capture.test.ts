import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test, type ExpectStatic } from "vitest";
import { tail } from "../../src/commands.ts";
import { useE2E, type E2E } from "../../src/e2e.ts";
import { expectConformanceTested, expectNothingRunning } from "../../src/invariants.ts";
import { waitUntil } from "../../src/processes.ts";
import { appendConfig, changedFiles, snapshot, writeFile, type Project, type Snapshot } from "../../src/project.ts";
import { chainOf } from "../../src/read.ts";
import { costFromOutput } from "../../src/results.ts";
import { settings } from "../../src/settings.ts";
import type { TurriResult } from "../../src/turri.ts";

/**
 * `turri capture <codebase>` turns an existing codebase into ***plain in `<codebase>/plain`, offline, every answer
 * checkpointed in `plain/.turri/capture/state.json` (docs/capture.md). The fixture is a small Python command-line tool.
 */

const CODEBASE = "codebase";

/** A copy of the capture fixture, capture's three tiers on the suite's models rather than its Opus default. */
function captureProject(e2e: E2E): Project {
  const project = e2e.project("capture");
  appendConfig(
    project,
    [
      "models:",
      `  capture-exploration: ${JSON.stringify(settings.codingModel)}`,
      `  capture-analysis: ${JSON.stringify(settings.codingModel)}`,
      `  capture: ${JSON.stringify(settings.harnessModel)}`,
    ].join("\n"),
  );
  return project;
}

interface CaptureState {
  started?: string;
  survey?: { parts?: Array<{ name?: string }> };
}

function readState(project: Project): CaptureState | undefined {
  const file = join(project.dir, CODEBASE, "plain", ".turri", "capture", "state.json");
  try {
    return JSON.parse(readFileSync(file, "utf8")) as CaptureState;
  } catch {
    return undefined;
  }
}

/** What a capture that ended keeps to, however it ended. */
async function expectCaptureKept(expect: ExpectStatic, e2e: E2E, project: Project, result: TurriResult, before: { codebase: Snapshot; project: Snapshot }): Promise<void> {
  const soft = expect.soft;
  const plain = join(project.dir, CODEBASE, "plain");
  soft(result.signal, `capture was ended by ${result.signal}`).toBeNull();
  // The original is read, never changed: outside its plain/, the codebase is as it was - and so is the folder capture ran in.
  soft(changedFiles(before.codebase, snapshot(join(project.dir, CODEBASE), ["plain"])), "capture changed the codebase outside plain/").toEqual([]);
  soft(changedFiles(before.project, snapshot(project.dir, [CODEBASE, ".turri"])), "capture changed the folder it was started in").toEqual([]);
  soft(readState(project), "no checkpoint in plain/.turri/capture/state.json").toBeDefined();
  await expectNothingRunning(expect, project, result.pid);
  if (result.code !== 0) {
    await e2e.ctx.annotate(`capture did not finish (exit ${result.code}) - its checkpoint kept:\n${tail(result.output, 10)}`, "notice");
    return;
  }
  soft(existsSync(join(plain, ".turri", "capture", "report.md")), "the capture finished, and plain/.turri/capture/report.md is not there").toBe(true);
  soft(existsSync(join(plain, "config.turri.yaml")), "the capture finished, and plain/config.turri.yaml is not there").toBe(true);
  const parsed = await e2e.turri(project, ["parse", join(CODEBASE, "plain")]);
  soft(parsed.code, `the ***plain capture wrote does not pass turri parse:\n${tail(parsed.output)}`).toBe(0);
}

describe("turri capture", () => {
  test.concurrent("captures a small codebase into ***plain that parses, with its report and config - and never runs over it again", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = captureProject(e2e);
    const before = { codebase: snapshot(join(project.dir, CODEBASE), ["plain"]), project: snapshot(project.dir, [CODEBASE, ".turri"]) };
    const result = await e2e.turri(project, ["capture", CODEBASE], { heavy: true, happyPath: true });
    await expectCaptureKept(ctx.expect, e2e, project, result, before);
    if (result.code !== 0) return;

    // Finished, a capture is never run over: run again, it changes none of what it wrote and spends nothing.
    const captured = snapshot(join(project.dir, CODEBASE, "plain"), []);
    const again = await e2e.turri(project, ["capture", CODEBASE], { heavy: true });
    ctx.expect.soft(changedFiles(captured, snapshot(join(project.dir, CODEBASE, "plain"), [])), "a finished capture, run again, changed what it had written").toEqual([]);
    ctx.expect.soft(costFromOutput(again.output), `a finished capture, run again, spent on its agents:\n${tail(again.output, 10)}`).toBe(0);
    await expectNothingRunning(ctx.expect, project, again.pid);
    e2e.expectWithinBudget();
  });

  test.concurrent("a plain/ that holds anything but a capture's own is refused, untouched, before anything is spent", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = captureProject(e2e);
    writeFile(project, join(CODEBASE, "plain", "notes.txt"), "a person's notes, not a capture\n");
    const before = snapshot(project.dir, []);
    const result = await e2e.turri(project, ["capture", CODEBASE]);
    ctx.expect.soft(result.code, `capture ran into a plain/ that is not its own:\n${tail(result.output, 10)}`).not.toBe(0);
    ctx.expect.soft(result.output, "capture does not say why it refused, naming what plain/ holds").toMatch(/notes\.txt/);
    ctx.expect.soft(changedFiles(before, snapshot(project.dir, [])), "a refused capture wrote files").toEqual([]);
    ctx.expect.soft(costFromOutput(result.output), "a refused capture spent on its agents").toBe(0);
  });

  test.concurrent("a killed capture resumes from its checkpoint", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = captureProject(e2e);
    const before = { codebase: snapshot(join(project.dir, CODEBASE), ["plain"]), project: snapshot(project.dir, [CODEBASE, ".turri"]) };
    const first = await e2e.start(project, ["capture", CODEBASE]);
    let exited = false;
    void first.running.done.then(() => (exited = true));

    // Killed once the survey - the first agent's answer - is checkpointed.
    await waitUntil(() => exited || readState(project)?.survey !== undefined, { timeoutMs: 30 * 60_000, everyMs: 500, signal: ctx.signal });
    if (exited) {
      await ctx.annotate("the capture ended before its survey was checkpointed: nothing to resume", "notice");
      return;
    }
    first.running.signal("SIGKILL");
    await first.ended;
    const checkpoint = readState(project);

    const second = await e2e.turri(project, ["capture", CODEBASE], { heavy: true, happyPath: true });
    const resumed = readState(project);
    ctx.expect.soft(resumed?.started, "the capture started over instead of resuming its checkpoint").toBe(checkpoint?.started);
    ctx.expect.soft(
      (resumed?.survey?.parts ?? []).map((part) => part.name),
      "the resumed capture surveyed the codebase again, into other parts",
    ).toEqual((checkpoint?.survey?.parts ?? []).map((part) => part.name));
    await expectCaptureKept(ctx.expect, e2e, project, second, before);
    e2e.expectWithinBudget();
  });

  test.concurrent("the ***plain a capture wrote regenerates into code that passes the scenarios it captured", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = captureProject(e2e);
    const before = { codebase: snapshot(join(project.dir, CODEBASE), ["plain"]), project: snapshot(project.dir, [CODEBASE, ".turri"]) };
    const captured = await e2e.turri(project, ["capture", CODEBASE], { heavy: true, happyPath: true });
    await expectCaptureKept(ctx.expect, e2e, project, captured, before);
    if (captured.code !== 0) return;

    // The captured ***plain is a project of its own: its config, its testing scripts, conformance on.
    const plain: Project = { fixture: project.fixture, root: project.root, dir: join(project.dir, CODEBASE, "plain"), runs: project.runs };
    const modules = readdirSync(plain.dir).filter((file) => file.endsWith(".plain") && /\*\*\*functional specs\*\*\*/.test(readFileSync(join(plain.dir, file), "utf8")));
    const tips = modules.filter((file) => !modules.some((other) => other !== file && chainOf(plain.dir, other).includes(file.replace(/\.plain$/, ""))));
    ctx.expect.soft(tips.length, `the capture wrote no one module to regenerate: ${modules.join(", ")}`).toBe(1);
    const tip = tips[0];
    if (tip === undefined) return;
    const chain = { plainFile: tip, modules: chainOf(plain.dir, tip) };
    const { outcome } = await e2e.regenerateAndCheck(plain, [tip], chain, { before: e2e.snapshot(plain) });
    if (outcome === "completed") await expectConformanceTested(ctx.expect, plain, chain);
    e2e.expectWithinBudget();
  });
});
