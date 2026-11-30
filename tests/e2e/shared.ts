import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tail } from "../../src/commands.ts";
import type { E2E, RegenerateRun } from "../../src/e2e.ts";
import type { Chain } from "../../src/invariants.ts";
import { waitUntil } from "../../src/processes.ts";
import { snapshot, type ConfigValue, type Project, type Snapshot } from "../../src/project.ts";
import { ledgerRunOf, lineage, moduleDir, runEntries } from "../../src/read.ts";

/** The cli fixture's module: tally, two functional specs, on stdlib/cli/python-argparse. */
export const TALLY: Chain = { plainFile: "tally.plain", modules: ["tally"] };

/** The chain fixture: app requires base, and is built on its code. */
export const CHAIN: Chain = { plainFile: "app.plain", modules: ["base", "app"] };

/** tally's count-words functional spec, as the fixture has it. */
export const COUNT_WORDS = "`tally words <text>` prints how many words `<text>` has - the runs of characters between whitespace - as a number on a line of its own.";

/** A functional spec a test adds to tally. */
export const COUNT_CHARS = "\n# count-chars\n`tally chars <text>` prints how many characters `<text>` has, as a number on a line of its own.\n";

/**
 * A fixture regenerated, every promise checked, ready to change - or undefined when that run did not complete, and
 * there is nothing to change (said beside the test, and a failure under E2E_STRICT).
 */
export async function built(e2e: E2E, options: { fixture?: string; chain?: Chain; config?: Record<string, ConfigValue> } = {}): Promise<Project | undefined> {
  const chain = options.chain ?? TALLY;
  const project = e2e.project(options.fixture ?? "cli", options.config ?? {});
  const { outcome } = await e2e.regenerateAndCheck(project, [chain.plainFile], chain, { before: e2e.snapshot(project) });
  return outcome === "completed" ? project : undefined;
}

/** A module's code as its files are, turri's own records and what installs leave out: what a test-only change may not touch. */
export function codeFiles(project: Project, module: string): Snapshot {
  const all = snapshot(join(moduleDir(project.dir, module), "code"), [".venv", "node_modules", "__pycache__", ".mypy_cache", ".ruff_cache", ".pytest_cache"]);
  return new Map([...all].filter(([file]) => !/(^|\/)\.turri[^/]*$/.test(file) && !file.includes("__pycache__/")));
}

/** No pulse landed: no commit but the module as turri found it, and the run did not exit 0. */
export function expectNothingLanded(e2e: E2E, project: Project, run: RegenerateRun, module = "tally"): void {
  const why = `\n${tail(run.result.output, 25)}`;
  e2e.ctx.expect.soft(run.result.code, `the run cannot pass, and turri exited 0${why}`).not.toBe(0);
  e2e.ctx.expect.soft((run.view?.pulses ?? []).filter((pulse) => pulse.finished?.landed === true).map((pulse) => pulse.id), `a pulse landed${why}`).toEqual([]);
  e2e.ctx.expect.soft(
    lineage(project.dir, module).map((commit) => commit.subject).filter((subject) => !subject.startsWith("the module as turri found it") && !/^pulse \d+ rolled back/.test(subject)),
    "commits other than the module as found and a rolled-back pulse's notes",
  ).toEqual([]);
}

/** Once a pulse is under way - started, its coding agent at work - or false when turri exited first. */
export async function pulseUnderWay(e2e: E2E, project: Project, pid: number, exited: () => boolean): Promise<boolean> {
  await waitUntil(
    () => {
      if (exited()) return true;
      const run = ledgerRunOf(project.dir, pid);
      return run !== undefined && runEntries(project.dir, run).some((entry) => entry.kind === "model.call" && entry.job !== undefined);
    },
    { timeoutMs: 20 * 60_000, everyMs: 500, signal: e2e.ctx.signal },
  );
  return !exited();
}

/** Why the pulses of a run that did not land did not, as `.turri/pulses/<id>.md` keeps it - every one's, together. */
export function failureReports(project: Project, run: RegenerateRun): string {
  return (run.view?.pulses ?? [])
    .map((pulse) => join(project.dir, ".turri", "pulses", `${pulse.id}.md`))
    .filter((file) => existsSync(file))
    .map((file) => readFileSync(file, "utf8"))
    .join("\n");
}

/**
 * The model calls a run's pulses made to build anything: every agent's but the diagnosis turri runs once a pulse has
 * failed, which works out why and builds nothing.
 */
export function buildingCalls(run: RegenerateRun): number {
  const pulses = new Set((run.view?.pulses ?? []).map((pulse) => pulse.id));
  return run.entries.filter((entry) => entry.kind === "model.call" && entry.job !== undefined && pulses.has(entry.job) && entry.agent?.role !== "diagnosis").length;
}
