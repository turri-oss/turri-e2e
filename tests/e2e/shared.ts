import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ExpectStatic } from "vitest";
import type { Chat, ChatSession } from "../../src/chat.ts";
import { tail } from "../../src/commands.ts";
import type { E2E, RegenerateRun } from "../../src/e2e.ts";
import { expectNothingRunning, type Chain } from "../../src/invariants.ts";
import { waitUntil } from "../../src/processes.ts";
import { changedFiles, listFiles, snapshot, type ConfigValue, type Project, type Snapshot } from "../../src/project.ts";
import { chainOf, ledgerRunOf, lineage, moduleDir, runEntries } from "../../src/read.ts";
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

/** The config keys a headless script repair may change: where the testing scripts are, and `toolchains:`. */
const REPAIRABLE_KEYS = /^(unittests-script|conformance-tests-script|prepare-environment-script|toolchains):/;

/** The lines of a config, comments and blank lines left out - each `toolchains:` entry under its key. */
function configLines(text: string): string[] {
  return text.split("\n").filter((line) => line.trim() !== "" && !line.trim().startsWith("#"));
}

/**
 * A run with no front end repaired a testing script the pulse failed on, and ran the pulse again (the core's
 * docs/headless.md, "A testing script that is wrong"): what it changed is only testing scripts in `scripts` and, in
 * `config.turri.yaml`, where they are and `toolchains:` - never the code, the tests or the ***plain - each repair in the
 * ledger (`script.repaired`) and in the run report's `script_repairs`. The files it may have changed are left out of
 * `before` by the caller. Returns how many repairs there were.
 */
export function expectScriptRepaired(e2e: E2E, project: Project, run: RegenerateRun, configBefore: string, scripts: RegExp): number {
  const soft = e2e.ctx.expect.soft;
  const why = `\n${tail(run.result.output, 25)}`;
  const repairs = run.entries.flatMap((entry) => (entry.kind === "script.repaired" ? [entry] : []));
  soft(repairs.length, `the testing script could never pass, and turri repaired none${why}`).toBeGreaterThan(0);
  const files = repairs.flatMap((repair) => repair.files);
  soft(files.filter((file) => file !== "config.turri.yaml" && !scripts.test(file)), "the repair changed files that are not the testing scripts").toEqual([]);
  soft(run.report?.script_repairs?.length, "the run report's script_repairs are not the ledger's").toBe(repairs.length);
  // In config.turri.yaml, only where the scripts are and toolchains: - what the module is, its models, its limits, kept.
  const configAfter = existsSync(join(project.dir, "config.turri.yaml")) ? readFileSync(join(project.dir, "config.turri.yaml"), "utf8") : "";
  const before = configLines(configBefore);
  const after = configLines(configAfter);
  const changed = [...before.filter((line) => !after.includes(line)), ...after.filter((line) => !before.includes(line))];
  soft(changed.filter((line) => !REPAIRABLE_KEYS.test(line) && !/^\s/.test(line)), "the repair changed config.turri.yaml beyond where the testing scripts are and toolchains:").toEqual([]);
  return repairs.length;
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

/** A copy of the capture fixture: a project on the suite's models, holding the codebase to capture. */
export function captureProject(e2e: E2E): Project {
  // The chat writes the ***plain on harness-model, its writers too: the capture has no models of its own (docs/capture.md).
  return e2e.project("capture");
}

/** A capture's pieces, as turri keeps them in plain/.turri/capture/pieces.json: each one's words, when it started and was done. */
export interface CapturePieces {
  codebase?: string;
  pieces: Array<{ what?: string; started: number; done?: number }>;
}

/** The pieces of the capture into the codebase's plain/ - none before a capture starts. */
export function readPieces(project: Project): CapturePieces | undefined {
  const file = join(project.dir, CODEBASE, "plain", ".turri", "capture", "pieces.json");
  try {
    return JSON.parse(readFileSync(file, "utf8")) as CapturePieces;
  } catch {
    return undefined;
  }
}

/** Whether the capture's last piece is done - its submit_capture accepted. */
export function captureDone(project: Project): boolean {
  return readPieces(project)?.pieces.at(-1)?.done !== undefined;
}

/** How a capture run in a chat ended, as the chat was told - and the session it ran in. */
export interface CaptureEnd {
  finished: boolean;
  /** Why it did not finish, as it said. */
  why: string;
  session: ChatSession;
}

/** How the capture a chat ran with /capture ended: done once its piece is, as turri records it. */
export function chatCaptureEnd(chat: Chat, project: Project): CaptureEnd {
  const finished = captureDone(project);
  return { finished, why: finished ? "" : `its piece was never done - the chat's last words:\n${chat.said().at(-1) ?? "(none)"}`, session: chat };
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
  // Running the original to check scenarios on it leaves what running it does - Python's __pycache__/ - and that is no
  // change to the codebase.
  const changed = changedFiles(before.codebase, snapshot(join(project.dir, CODEBASE), ["plain"])).filter((change) => !/(^|\/)__pycache__\//.test(change));
  soft(changed, "capture changed the codebase outside plain/").toEqual([]);
  soft(changedFiles(before.project, snapshot(project.dir, [CODEBASE, ".turri"])), "capture changed the folder it was started in").toEqual([]);
  soft(readPieces(project)?.pieces.length, "no piece of the capture recorded in plain/.turri/capture/pieces.json").toBeGreaterThan(0);
  soft(existsSync(join(plain, ".turri", "capture", "map.json")), "no map of the codebase in plain/.turri/capture/map.json").toBe(true);
  await expectNothingRunning(expect, project, end?.session.sessionPid() ?? result.pid, end?.session.processGroup() ?? result.pid);
  if (!finished) {
    const why = end !== undefined ? end.why : tail(result.output, 10);
    await e2e.note(`capture did not finish - its working files kept:\n${why}`);
    return;
  }
  soft(existsSync(join(plain, ".turri", "capture", "report.md")), "the capture finished, and plain/.turri/capture/report.md is not there").toBe(true);
  soft(existsSync(join(plain, "config.turri.yaml")), "the capture finished, and plain/config.turri.yaml is not there").toBe(true);
  const parsed = await e2e.turri(project, ["parse", join(CODEBASE, "plain")]);
  soft(parsed.code, `the ***plain capture wrote does not pass turri parse:\n${tail(parsed.output)}`).toBe(0);
}

/**
 * Whether a capture wrote any scenarios - a test plain file in its project's tests/. A capture may write none: a functional
 * spec needs scenarios only by the rules, and with none, regenerating it writes no conformance tests.
 */
export function capturedScenarios(plainDir: string): boolean {
  return listFiles(join(plainDir, "tests")).some((file) => file.endsWith(".plain"));
}

/** The modules at the top of the chains of ***plain a capture wrote: each a .plain with functional specs nothing requires. */
export function capturedTips(plainDir: string): string[] {
  const modules = readdirSync(plainDir).filter((file) => file.endsWith(".plain") && /\*\*\*functional specs\*\*\*/.test(readFileSync(join(plainDir, file), "utf8")));
  return modules.filter((file) => !modules.some((other) => other !== file && chainOf(plainDir, other).includes(file.replace(/\.plain$/, ""))));
}
