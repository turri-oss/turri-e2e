import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "vitest";
import { tail } from "../../src/commands.ts";
import { useE2E } from "../../src/e2e.ts";
import { expectConformanceTested, expectNothingRunning } from "../../src/invariants.ts";
import { waitUntil } from "../../src/processes.ts";
import { changedFiles, snapshot, writeFile, type Project } from "../../src/project.ts";
import { chainOf } from "../../src/read.ts";
import { costFromOutput } from "../../src/results.ts";
import { CODEBASE, capturedScenarios, captureProject, capturedTips, expectCaptureKept, readPieces } from "./shared.ts";

/**
 * `turri capture <codebase>` turns an existing codebase into ***plain in `<codebase>/plain`, unattended: the chat's agent
 * captures it from a map of the code, its working files - the map, the pieces, its plan and report - in
 * `plain/.turri/capture/` (docs/capture.md). The fixture is a small Python command-line tool.
 */

describe("turri capture", () => {
  test.concurrent("captures a small codebase into ***plain that parses, with its report and config - and run again, captures nothing again", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = captureProject(e2e);
    const before = { codebase: snapshot(join(project.dir, CODEBASE), ["plain"]), project: snapshot(project.dir, [CODEBASE, ".turri"]) };
    const result = await e2e.turri(project, ["capture", CODEBASE], { heavy: true, happyPath: true });
    await expectCaptureKept(ctx.expect, e2e, project, result, before);
    if (result.code !== 0) return;

    // Done, /capture alone captures the rest - none, all the code accounted for: what is captured is not captured
    // again, so the ***plain it wrote is as it was. Only its working files say it was run again.
    const captured = snapshot(join(project.dir, CODEBASE, "plain"), [".turri"]);
    const again = await e2e.turri(project, ["capture", CODEBASE], { heavy: true });
    ctx.expect.soft(again.code, `a finished capture, run again, failed:\n${tail(again.output, 10)}`).toBe(0);
    ctx.expect.soft(changedFiles(captured, snapshot(join(project.dir, CODEBASE, "plain"), [".turri"])), "a finished capture, run again, changed the ***plain it had written").toEqual([]);
    await expectNothingRunning(ctx.expect, project, again.pid);
    e2e.expectWithinBudget();
  });

  test.concurrent("a plain/ that holds anything but a capture's own is refused, untouched, before anything is spent", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = captureProject(e2e);
    writeFile(project, join(CODEBASE, "plain", "notes.txt"), "a person's notes, not a capture\n");
    // The folder it is run in is a turri project: what turri keeps of its own run there, in .turri/, is not the capture's.
    const before = snapshot(project.dir, [".turri"]);
    const result = await e2e.turri(project, ["capture", CODEBASE]);
    ctx.expect.soft(result.code, `capture ran into a plain/ that is not its own:\n${tail(result.output, 10)}`).not.toBe(0);
    ctx.expect.soft(result.output, "capture does not say why it refused, naming what plain/ holds").toMatch(/notes\.txt/);
    ctx.expect.soft(changedFiles(before, snapshot(project.dir, [".turri"])), "a refused capture wrote files").toEqual([]);
    ctx.expect.soft(costFromOutput(result.output), "a refused capture spent on its agents").toBe(0);
  });

  test.concurrent("a killed capture goes on with the same piece, from what it kept", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = captureProject(e2e);
    const before = { codebase: snapshot(join(project.dir, CODEBASE), ["plain"]), project: snapshot(project.dir, [CODEBASE, ".turri"]) };
    const map = join(project.dir, CODEBASE, "plain", ".turri", "capture", "map.md");
    const first = await e2e.start(project, ["capture", CODEBASE]);
    let exited = false;
    void first.running.done.then(() => (exited = true));

    // Killed part-way: a minute after the harness wrote the map and briefed the agent - well before a capture of the
    // fixture ends, some three minutes in. The agent gives its plan when it likes, so that is no mark to wait for.
    await waitUntil(() => exited || existsSync(map), { timeoutMs: 10 * 60_000, everyMs: 500, signal: ctx.signal });
    await waitUntil(() => exited, { timeoutMs: 60_000, everyMs: 500, signal: ctx.signal });
    const endedByItself = exited;
    if (!endedByItself) first.running.signal("SIGKILL");
    await first.ended;
    const killed = readPieces(project);
    if (endedByItself || killed?.pieces.at(-1)?.done !== undefined) {
      await e2e.note("the capture ended before it could be killed part-way: nothing to go on with");
      return;
    }
    ctx.expect.soft(killed?.pieces.length, "the killed capture recorded no piece").toBe(1);

    // Run again, alone: the piece stopped is gone on with - the same one, not a new piece.
    const second = await e2e.turri(project, ["capture", CODEBASE], { heavy: true, happyPath: true });
    const resumed = readPieces(project);
    ctx.expect.soft(resumed?.pieces.map((piece) => piece.started), "the capture started a new piece instead of going on with the one killed").toEqual(killed?.pieces.map((piece) => piece.started));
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
    const tips = capturedTips(plain.dir);
    ctx.expect.soft(tips.length, `the capture wrote no one module to regenerate: ${tips.join(", ")}`).toBe(1);
    const tip = tips[0];
    if (tip === undefined) return;
    const chain = { plainFile: tip, modules: chainOf(plain.dir, tip) };
    const { outcome } = await e2e.regenerateAndCheck(plain, [tip], chain, { before: e2e.snapshot(plain) });
    if (outcome === "completed" && capturedScenarios(plain.dir)) await expectConformanceTested(ctx.expect, plain, chain);
    e2e.expectWithinBudget();
  });
});
