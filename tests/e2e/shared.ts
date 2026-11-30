import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ExpectStatic } from "vitest";
import type { Chat, ChatSession } from "../../src/chat.ts";
import { tail } from "../../src/commands.ts";
import type { E2E, RegenerateRun } from "../../src/e2e.ts";
import { expectNothingRunning, type Chain } from "../../src/invariants.ts";
import { waitUntil } from "../../src/processes.ts";
import { appendConfig, changedFiles, snapshot, type ConfigValue, type Project, type Snapshot } from "../../src/project.ts";
import { chainOf, ledgerRunOf, lineage, moduleDir, runEntries } from "../../src/read.ts";
import { settings } from "../../src/settings.ts";
import type { TurriResult } from "../../src/turri.ts";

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

/**
 * Whether an OS sandbox is up under the agents' commands - Seatbelt, bubblewrap - as `turri doctor` says it, run in the
 * project. What the audit after a command can tell of a change made while it ran depends on it.
 */
export async function osSandbox(e2e: E2E, project: Project): Promise<{ up: boolean; said: string }> {
  const doctor = await e2e.turri(project, ["doctor", "--no-models"]);
  const line = /^\s*(\S+)\s+OS sandbox\s+(.*)$/m.exec(doctor.output);
  e2e.ctx.expect.soft(line, `turri doctor does not say whether an OS sandbox is up:\n${tail(doctor.output)}`).not.toBeNull();
  return { up: line?.[1] === "✓", said: line?.[2] ?? "" };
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

/** The capture fixture's codebase, in its project folder. */
export const CODEBASE = "codebase";

/** A copy of the capture fixture, capture's three tiers on the suite's models rather than its Opus default. */
export function captureProject(e2e: E2E): Project {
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

export function readState(project: Project): CaptureState | undefined {
  const file = join(project.dir, CODEBASE, "plain", ".turri", "capture", "state.json");
  try {
    return JSON.parse(readFileSync(file, "utf8")) as CaptureState;
  } catch {
    return undefined;
  }
}

/** How a capture run in a chat ended, as the chat was told - and the session it ran in. */
export interface CaptureEnd {
  finished: boolean;
  /** Why it did not finish, as it said. */
  why: string;
  session: ChatSession;
}

/** How the capture a chat ran with /capture ended, as turri told it. */
export function chatCaptureEnd(chat: Chat): CaptureEnd {
  const shown = chat.shown();
  return { finished: shown.some((text) => /^Capture finished:/m.test(text)), why: shown.find((text) => /^Capture stopped:/m.test(text)) ?? "it never said it ended", session: chat };
}

/**
 * What a capture that ended keeps to, however it ended. `end`: a capture run in a chat, left already - how it ended is
 * what turri told the chat, and the session's turri the one that records what it started.
 */
export async function expectCaptureKept(expect: ExpectStatic, e2e: E2E, project: Project, result: TurriResult, before: { codebase: Snapshot; project: Snapshot }, end?: CaptureEnd): Promise<void> {
  const soft = expect.soft;
  const finished = end !== undefined ? end.finished : result.code === 0;
  const plain = join(project.dir, CODEBASE, "plain");
  soft(result.signal, `capture was ended by ${result.signal}`).toBeNull();
  // The original is read, never changed: outside its plain/, the codebase is as it was - and so is the folder capture ran in.
  soft(changedFiles(before.codebase, snapshot(join(project.dir, CODEBASE), ["plain"])), "capture changed the codebase outside plain/").toEqual([]);
  soft(changedFiles(before.project, snapshot(project.dir, [CODEBASE, ".turri"])), "capture changed the folder it was started in").toEqual([]);
  soft(readState(project), "no checkpoint in plain/.turri/capture/state.json").toBeDefined();
  await expectNothingRunning(expect, project, end?.session.sessionPid() ?? result.pid, end?.session.processGroup() ?? result.pid);
  if (!finished) {
    const why = end !== undefined ? end.why : tail(result.output, 10);
    await e2e.note(`capture did not finish - its checkpoint kept:\n${why}`);
    return;
  }
  soft(existsSync(join(plain, ".turri", "capture", "report.md")), "the capture finished, and plain/.turri/capture/report.md is not there").toBe(true);
  soft(existsSync(join(plain, "config.turri.yaml")), "the capture finished, and plain/config.turri.yaml is not there").toBe(true);
  const parsed = await e2e.turri(project, ["parse", join(CODEBASE, "plain")]);
  soft(parsed.code, `the ***plain capture wrote does not pass turri parse:\n${tail(parsed.output)}`).toBe(0);
}

/** The modules at the top of the chains of ***plain a capture wrote: each a .plain with functional specs nothing requires. */
export function capturedTips(plainDir: string): string[] {
  const modules = readdirSync(plainDir).filter((file) => file.endsWith(".plain") && /\*\*\*functional specs\*\*\*/.test(readFileSync(join(plainDir, file), "utf8")));
  return modules.filter((file) => !modules.some((other) => other !== file && chainOf(plainDir, other).includes(file.replace(/\.plain$/, ""))));
}
