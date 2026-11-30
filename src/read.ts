import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { historyLog, readDrift, readLedger, runViews, type DriftReport, type LedgerEntry, type PulseView, type RunView } from "@turri-dev/core/project";

/**
 * What turri did, read back through its core's public interface (`@turri-dev/core/project`) rather than its files'
 * formats - so the suite depends on that interface alone, and shows whether it is enough. Where it is not, the suite
 * reads what the docs promise on disk, marked `core-gap:`.
 */

export type { DriftReport, LedgerEntry, PulseView, RunView };

/** The ledger's run of the turri with this pid: each process is one run. */
export function ledgerRunOf(projectDir: string, pid: number): string | undefined {
  return readLedger(projectDir, { kinds: ["run.started"] }).find((entry) => entry.kind === "run.started" && entry.pid === pid)?.run;
}

/** The runs that started in the project since a time: each `run.started`, oldest first. */
export function readLedgerSince(projectDir: string, sinceMs: number): LedgerEntry[] {
  return readLedger(projectDir, { kinds: ["run.started"], since: new Date(sinceMs) });
}

/** Every ledger entry of a run. */
export function runEntries(projectDir: string, run: string): LedgerEntry[] {
  return readLedger(projectDir, { run });
}

/** A run and its pulses, as the chat's `pulses` reads them. */
export function runView(projectDir: string, run: string): RunView | undefined {
  return runViews(projectDir).find((view) => view.run === run);
}

/** Every pulse of the project's ledger, of every run, by its id. */
export function everyPulse(projectDir: string): Map<string, PulseView> {
  const pulses = new Map<string, PulseView>();
  for (const view of runViews(projectDir)) for (const pulse of view.pulses) pulses.set(pulse.id, pulse);
  return pulses;
}

/** How far each codebase of a module's chain has drifted from its spec - what `turri drift` says. */
export function drift(projectDir: string, plainFile: string): DriftReport[] {
  return readDrift(plainFile, projectDir);
}

/**
 * Whether the drift says "Fully regenerated": in every codebase the code - and its conformance tests, where there are
 * any - regenerated from the spec as it is, no rename left, nothing regenerating, nothing holding it back. The test
 * `turri drift` prints its verdict on (`describeDrift`).
 */
export function regenerated(reports: DriftReport[]): boolean {
  return (
    reports.length > 0 &&
    reports.every(
      (report) =>
        report.code === null &&
        (report.conformance === null || report.conformance === undefined) &&
        (report.renames ?? []).length === 0 &&
        report.running === undefined &&
        report.why === undefined &&
        report.startOver === undefined,
    )
  );
}

/** One commit of a module's lineage. */
export interface Commit {
  hash: string;
  when: string;
  subject: string;
}

/** A module's lineage, newest first: every commit of its `.plaingit`, as `turri lineage` lists them. */
export function lineage(projectDir: string, module: string): Commit[] {
  const text = historyLog(module, { cwd: projectDir, limit: 10_000 });
  return text
    .split("\n")
    .map((line) => /^(\S+) {2}(\d{4}-\d\d-\d\d \d\d:\d\d) {2}(.*)$/.exec(line))
    .filter((match): match is RegExpExecArray => match !== null)
    .map((match) => ({ hash: match[1]!, when: match[2]!, subject: match[3]! }));
}

/** The folder of a module's code and tests, and its history. */
export function moduleDir(projectDir: string, module: string): string {
  return join(projectDir, "plain_modules", module);
}

/**
 * What git says is uncommitted in a module's folder: code, tests and records must agree with the last commit.
 * core-gap: the core offers the lineage, not whether the working tree is at its last commit.
 */
export function uncommitted(projectDir: string, module: string): string[] {
  const dir = moduleDir(projectDir, module);
  if (!existsSync(join(dir, ".plaingit"))) return [];
  const status = spawnSync("git", ["--git-dir", join(dir, ".plaingit"), "--work-tree", dir, "status", "--porcelain", "--untracked-files=all"], {
    cwd: dir,
    encoding: "utf8",
  });
  if (status.status !== 0) return [`git status failed: ${status.stderr.trim()}`];
  return status.stdout.split("\n").filter((line) => line.trim() !== "");
}

/** What a regeneration has to do, by case: the functional specs each case names, as `<module>:<func-id>`. */
export interface Cases {
  add: string[];
  patch: string[];
  delete: string[];
  again: string[];
}

const named = (specs: Array<{ funcId: string; module?: string }>, module: string) => specs.map((spec) => `${spec.module ?? module}:${spec.funcId}`).sort();

/** The code work the drift says is left, in every codebase of the module's chain. */
export function driftCases(reports: DriftReport[]): Cases {
  const cases: Cases = { add: [], patch: [], delete: [], again: [] };
  for (const report of reports) {
    if (report.code === null || report.code === undefined) continue;
    for (const key of ["add", "patch", "delete", "again"] as const) cases[key].push(...named(report.code[key], report.module));
  }
  return cases;
}

/** What the pulses were queued to regenerate, every pulse's cases together. */
export function pulseCases(pulses: PulseView[]): Cases {
  const cases: Cases = { add: [], patch: [], delete: [], again: [] };
  for (const pulse of pulses) {
    const queued = pulse.queued?.cases;
    if (queued === undefined) continue;
    for (const key of ["add", "patch", "delete", "again"] as const) cases[key].push(...named(queued[key], pulse.queued?.module ?? ""));
  }
  for (const key of ["add", "patch", "delete", "again"] as const) cases[key] = [...new Set(cases[key])].sort();
  return cases;
}

/**
 * The files a folder of a module - `code`, `tests` - holds at its last commit, by their paths in that folder.
 * core-gap: the core offers each commit's diff (`historyShow`), not a commit's tree.
 */
export function committedFiles(projectDir: string, module: string, folder: string): string[] {
  const dir = moduleDir(projectDir, module);
  if (!existsSync(join(dir, ".plaingit"))) return [];
  const listed = spawnSync("git", ["--git-dir", join(dir, ".plaingit"), "ls-tree", "-r", "--name-only", "HEAD", "--", `${folder}/`], { cwd: dir, encoding: "utf8" });
  if (listed.status !== 0) return [];
  return listed.stdout
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => line.slice(folder.length + 1))
    .sort();
}

/** The modules of a spec's requires chain, bottom first, read from each module's frontmatter: the last is the tip. */
export function chainOf(projectDir: string, plainFile: string): string[] {
  const seen: string[] = [];
  const visit = (file: string) => {
    const module = file.replace(/\.plain$/, "").split("/").pop()!;
    if (seen.includes(module)) return;
    let text = "";
    try {
      text = readFileSync(join(projectDir, file), "utf8");
    } catch {
      // A module not in the project's folder: none of the suite's.
    }
    const frontmatter = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? "";
    const requires = /^requires:\n((?:\s+-\s+\S+\n?)+)/m.exec(frontmatter)?.[1] ?? "";
    for (const line of requires.split("\n")) {
      const required = /^\s+-\s+(\S+)/.exec(line)?.[1];
      if (required !== undefined) visit(`${required}.plain`);
    }
    seen.push(module);
  };
  visit(plainFile);
  return seen;
}
