import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "vitest";
import { tail } from "../../src/commands.ts";
import { useE2E, type E2E } from "../../src/e2e.ts";
import { expectNothingRunning } from "../../src/invariants.ts";
import { waitUntil } from "../../src/processes.ts";
import { changedFiles, listFiles, snapshot, type Project } from "../../src/project.ts";
import { settings } from "../../src/settings.ts";
import { CODEBASE } from "./shared.ts";

/**
 * A codebase of the person's with no project: `turri` there sets its project up in `plain/`, captured from it
 * (`capture-from: ..`), its code regenerated in `plain/plain_modules/` and the codebase never written - and with
 * `--in-place`, building into it (`build-into: ..`) (the core's docs/core.md#where-turri-opens). As a capture starts, turri
 * copies what of the codebase is neither code nor tests into `plain/base`, named `base-folder: base`, which a project
 * building into the codebase it is captured from ignores (docs/capture.md). All of it is the harness's, done before the
 * capture's agent is briefed: each run is stopped once it is, so the test spends next to nothing.
 */

/** The capture fixture's codebase alone, with no project above it: the fixture's own config.turri.yaml taken out. */
function bareCodebase(e2e: E2E): { project: Project; codebase: string } {
  const project = e2e.project("capture");
  rmSync(join(project.dir, "config.turri.yaml"));
  return { project, codebase: join(project.dir, CODEBASE) };
}

/** The suite's models for the capture, on the command line: the project turri sets up names none of its own. */
const MODELS = ["--harness-model", settings.harnessModel, "--coding-model", settings.codingModel];

/**
 * `turri capture` started in the codebase, and stopped once the harness has set the capture up - its map written, which
 * is after the config and the base folder and before the agent is briefed - or once it ends by itself. A map an earlier
 * run wrote is taken out first.
 */
async function captureSetUp(e2e: E2E, project: Project, codebase: string, extra: string[] = []): Promise<{ pid: number; output: string }> {
  const map = join(codebase, "plain", ".turri", "capture", "map.md");
  const atRoot = join(codebase, ".turri", "capture", "map.md");
  // A map an earlier run wrote is not this run's: taken out, so this one is waited for.
  rmSync(map, { force: true });
  rmSync(atRoot, { force: true });
  const started = await e2e.start(project, ["capture", ...extra, ...MODELS], { cwd: codebase });
  let exited = false;
  void started.ended.then(() => (exited = true));
  await waitUntil(() => exited || existsSync(map) || existsSync(atRoot), { timeoutMs: 5 * 60_000, everyMs: 200, signal: e2e.ctx.signal });
  started.running.killGroup();
  const result = await started.ended;
  return { pid: result.pid, output: result.output };
}

const config = (codebase: string) => readFileSync(join(codebase, "plain", "config.turri.yaml"), "utf8");

describe("a codebase's own project", () => {
  test.concurrent("is captured from the codebase and builds into nothing by default - plain/base written by turri, the codebase never written", async (ctx) => {
    const e2e = useE2E(ctx);
    const { project, codebase } = bareCodebase(e2e);
    const before = snapshot(codebase, ["plain", ".turri"]);
    const run = await captureSetUp(e2e, project, codebase);
    const why = `\n${tail(run.output, 15)}`;

    const written = existsSync(join(codebase, "plain", "config.turri.yaml")) ? config(codebase) : "";
    ctx.expect.soft(written, `no project was set up in the codebase's plain/${why}`).not.toBe("");
    ctx.expect.soft(written, "the project does not say what it is captured from").toMatch(/^capture-from: \.\.$/m);
    ctx.expect.soft(written, "the project builds into the codebase, which only --in-place asks for").not.toMatch(/^build-into:/m);
    ctx.expect.soft(written, "the project does not name the base folder capture wrote").toMatch(/^base-folder: base$/m);

    // The base folder: every file of the codebase that is neither code nor tests, as it is - and nothing else.
    const base = join(codebase, "plain", "base");
    const files = existsSync(base) ? listFiles(base).sort() : [];
    ctx.expect.soft(files, `plain/base does not hold the codebase's files that are neither code nor tests${why}`).toEqual(["README.md", "pyproject.toml"].sort());
    if (files.includes("README.md")) {
      ctx.expect.soft(readFileSync(join(base, "README.md"), "utf8"), "plain/base/README.md is not the codebase's README.md").toBe(readFileSync(join(codebase, "README.md"), "utf8"));
    }

    // Read, never written: the codebase outside plain/ is as it was, and turri keeps its own folder in the project.
    ctx.expect.soft(changedFiles(before, snapshot(codebase, ["plain", ".turri"])), "setting the capture up changed the codebase outside plain/").toEqual([]);
    ctx.expect.soft(existsSync(join(codebase, ".turri")), "turri kept its folder at the codebase's root, though the project builds into nothing").toBe(false);
    await expectNothingRunning(ctx.expect, project, run.pid);

    // The base folder is the codebase's starting point here, and doctor says so.
    const doctor = await e2e.turri(project, ["doctor", "--no-models"], { cwd: join(codebase, "plain") });
    ctx.expect.soft(doctor.output, `turri doctor does not show the base folder capture wrote:\n${tail(doctor.output)}`).toMatch(/base folder base/);
  });

  test.concurrent("builds into the codebase with --in-place - turned on for a project set up without it - its base folder ignored", async (ctx) => {
    const e2e = useE2E(ctx);
    const { project, codebase } = bareCodebase(e2e);
    const before = snapshot(codebase, ["plain", ".turri"]);

    // Set up without it: captured from the codebase, building into nothing.
    await captureSetUp(e2e, project, codebase);
    ctx.expect.soft(config(codebase), "set up without --in-place, the project builds into the codebase").not.toMatch(/^build-into:/m);

    // Run again with it, before any module is built: the project builds into the codebase from then on.
    const run = await captureSetUp(e2e, project, codebase, ["--in-place"]);
    const why = `\n${tail(run.output, 15)}`;
    const written = config(codebase);
    ctx.expect.soft(written, `--in-place did not make the project build into the codebase${why}`).toMatch(/^build-into: \.\.$/m);
    ctx.expect.soft(written, "the project no longer says what it is captured from").toMatch(/^capture-from: \.\.$/m);
    ctx.expect.soft(written, "the base folder capture wrote is no longer named").toMatch(/^base-folder: base$/m);
    ctx.expect.soft(existsSync(join(codebase, "plain", "base", "README.md")), "plain/base is gone").toBe(true);
    // The capture goes on there, its working folder moved to the codebase's root with turri's own: not refused for the
    // records it finds at the root, as if the codebase were a captured project.
    ctx.expect.soft(existsSync(join(codebase, ".turri", "capture", "map.md")), `the capture did not go on once the project built into the codebase${why}`).toBe(true);
    ctx.expect.soft(existsSync(join(codebase, "plain", ".turri")), "turri's folder stayed in plain/ once the project built into the codebase").toBe(false);
    ctx.expect.soft(changedFiles(before, snapshot(codebase, ["plain", ".turri"])), "setting the capture up changed the codebase outside plain/").toEqual([]);
    await expectNothingRunning(ctx.expect, project, run.pid);

    // Built into the codebase it is captured from, the project ignores its base folder: neither refused nor checked.
    const doctor = await e2e.turri(project, ["doctor", "--no-models"], { cwd: join(codebase, "plain") });
    ctx.expect.soft(doctor.output, `turri doctor refuses the base folder beside build-into:\n${tail(doctor.output)}`).not.toMatch(/build-into: and base-folder: are both set/);
    ctx.expect.soft(doctor.output, `turri doctor checks a base folder the project ignores:\n${tail(doctor.output)}`).not.toMatch(/base folder base/);
  });

  test.concurrent("set up building into the codebase from the first with --in-place", async (ctx) => {
    const e2e = useE2E(ctx);
    const { project, codebase } = bareCodebase(e2e);
    const run = await captureSetUp(e2e, project, codebase, ["--in-place"]);
    const why = `\n${tail(run.output, 15)}`;
    const written = existsSync(join(codebase, "plain", "config.turri.yaml")) ? config(codebase) : "";
    ctx.expect.soft(written, `--in-place set up no project building into the codebase${why}`).toMatch(/^build-into: \.\.$/m);
    ctx.expect.soft(written, "the project does not say what it is captured from").toMatch(/^capture-from: \.\.$/m);
    ctx.expect.soft(written, "the project does not name the base folder capture wrote").toMatch(/^base-folder: base$/m);
    // Built into the codebase, turri keeps its own folder at the codebase's root.
    ctx.expect.soft(existsSync(join(codebase, ".turri", "capture", "map.md")), "the capture's working folder is not at the codebase's root").toBe(true);
    await expectNothingRunning(ctx.expect, project, run.pid);
  });
});
