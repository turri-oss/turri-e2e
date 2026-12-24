import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { describe, test } from "vitest";
import { tail } from "../../src/commands.ts";
import { useE2E, type E2E } from "../../src/e2e.ts";
import { expectNothingRunning } from "../../src/invariants.ts";
import { setConfig, snapshot, suiteConfig, type Project } from "../../src/project.ts";
import { drift, ledgerRunOf, runEntries, type DriftReport, type LedgerEntry } from "../../src/read.ts";

/**
 * `build-into: ..` - tally built into an application of the person's, its project in `plain/` (the core's
 * docs/regenerating.md, "Building into a folder"). After a real run, what turri promises there is checked on disk and in
 * the ledger, whatever the model wrote:
 *
 * - the code map says, for each functional spec, the files its pulses changed - files that are there - and is committed
 *   with the application, so a clone of the person's repository shows it, turri's own history of the folder not there;
 * - regenerating from scratch is planned as any work: its first pulse a take-out - no shell, about 30 seconds - then
 *   its build, landing together or not at all, the person's own files and their git repository untouched.
 *
 * The fixture's folders are the application (`project.root/project`) and its ***plain project (`plain/` in it). The
 * person's .git is made here: a fixture holds none.
 */

/** The fixture copied, its ***plain project in plain/ given the suite's models, and the application a git repository. */
function application(e2e: E2E): { app: string; plain: Project } {
  const project = e2e.project("into");
  const app = project.dir;
  const plain: Project = { ...project, dir: join(app, "plain") };
  setConfig(plain, suiteConfig());
  // A build output the .gitignore keeps out: the old code, as a bundle holds it.
  mkdirSync(join(app, "dist"), { recursive: true });
  writeFileSync(join(app, "dist", "bundle.txt"), "the application as last built\n");
  git(app, "init", "-q");
  git(app, "add", "-A");
  git(app, "-c", "user.name=person", "-c", "user.email=person@localhost", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "the application");
  return { app, plain };
}

function git(cwd: string, ...args: string[]): string {
  const run = spawnSync("git", args, { cwd, encoding: "utf8" });
  return `${run.stdout}${run.stderr}`.trim();
}

/** The code map as the drift reads it: by `module:func-id`, each file and what its pulses added there. */
function codeMapOf(reports: DriftReport[]): Record<string, Record<string, string>> {
  const report = reports.find((each) => each.module === "tally");
  return Object.fromEntries((report?.codeMap ?? []).map((entry) => [entry.spec, Object.fromEntries(entry.files.map((file) => [file.file, file.what]))]));
}

const TAKE_OUT_FILE = join(".turri", "build-into", "code", ".turri-take-out.json");
const CODE_MAP_FILE = join(".turri", "build-into", "code", ".turri-codemap.json");
const SPECS = ["tally:count-lines", "tally:count-words"];

/** Build tally into the application: the run, and whether it completed. */
async function builtInto(e2e: E2E): Promise<{ app: string; plain: Project } | undefined> {
  const { app, plain } = application(e2e);
  const result = await e2e.turri(plain, ["regenerate", "tally.plain"], { heavy: true, happyPath: true });
  await expectNothingRunning(e2e.ctx.expect, plain, result.pid);
  if (result.code !== 0) {
    await e2e.note(`tally was not built into the application (exit ${result.code}):\n${tail(result.output, 15)}`);
    return undefined;
  }
  return { app, plain };
}

/** The person's own: their file, the ignored bundle, and their repository's commits, refs and stash. */
function persons(app: string): string {
  return [
    readFileSync(join(app, "NOTES.md"), "utf8"),
    readFileSync(join(app, "dist", "bundle.txt"), "utf8"),
    git(app, "rev-parse", "HEAD"),
    git(app, "for-each-ref"),
    git(app, "stash", "list"),
    git(app, "reflog"),
  ].join("\n---\n");
}

describe("building into an application", () => {
  test.concurrent("keeps a code map of where each functional spec's code is, committed with the application and shown on a clone", async (ctx) => {
    const e2e = useE2E(ctx);
    const built = await builtInto(e2e);
    if (built === undefined) return;
    const { app, plain } = built;
    const soft = ctx.expect.soft;

    const map = codeMapOf(drift(plain.dir, "tally.plain"));
    soft(Object.keys(map).sort(), "the code map has a functional spec built missing").toEqual(SPECS);
    // The files are the diff's: each is there, in the application, and none of turri's own or the project's.
    const files = Object.values(map).flatMap((entries) => Object.keys(entries));
    soft(files.filter((file) => !existsSync(join(app, file))), "the code map names files that are not there").toEqual([]);
    soft(files.filter((file) => file.startsWith(".turri") || file.startsWith("plain/") || file.startsWith(".git/")), "the code map names files that are not the code").toEqual([]);
    soft(Object.values(map).some((entries) => Object.values(entries).some((what) => what.trim() !== "")), "no file of the code map says what its pulse added").toBe(true);

    // Committed with the application: the person's git does not ignore it.
    soft(spawnSync("git", ["check-ignore", "-q", CODE_MAP_FILE], { cwd: app }).status, "the person's git ignores the code map").toBe(1);
    git(app, "add", "-A");
    git(app, "-c", "user.name=person", "-c", "user.email=person@localhost", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "tally, built by turri");

    // Another machine: a clone of the person's repository - turri's own history of the folder is not in it.
    const clone = join(plain.root, "clone");
    git(plain.root, "clone", "-q", app, clone);
    soft(existsSync(join(clone, ".turri", "build-into", "history")), "turri's history of the folder came with the clone").toBe(false);
    soft(codeMapOf(drift(join(clone, "plain"), "tally.plain")), "the clone shows another code map").toEqual(map);
    soft(drift(join(clone, "plain"), "tally.plain").find((report) => report.module === "tally")?.code, "the clone does not show tally built").toBeNull();
    e2e.expectWithinBudget();
  });

  test.concurrent("regenerates from scratch - a quick take-out with no shell in the first pulse, landing with its build - the person's files and repository untouched", async (ctx) => {
    const e2e = useE2E(ctx);
    const built = await builtInto(e2e);
    if (built === undefined) return;
    const { app, plain } = built;
    const soft = ctx.expect.soft;
    const before = persons(app);
    const code = snapshot(app, [".git", ".turri", "plain", "dist", ".venv", "__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache"]);
    // core-gap: inspect the two private histories independently, never the application's own .git.
    const history = (name: string, ...args: string[]) =>
      execFileSync("git", ["--git-dir", join(app, ".turri", "build-into", name), ...args], { cwd: app, encoding: "utf8" }).trim();
    const codeHead = history("history", "rev-parse", "HEAD");
    const recordsHead = history(".plaingit", "rev-parse", "HEAD");

    const result = await e2e.turri(plain, ["regenerate", "tally.plain", "--from-scratch"], { heavy: true, happyPath: true });
    await expectNothingRunning(ctx.expect, plain, result.pid);
    const run = ledgerRunOf(plain.dir, result.pid);
    soft(run, "the run is not in the ledger").toBeDefined();
    const entries: LedgerEntry[] = run !== undefined ? runEntries(plain.dir, run) : [];

    // The take-out: once, in the first pulse - an agent of its own, with no shell, done in about its 30 seconds.
    const takeOut = entries.filter((entry) => entry.agent?.label?.includes("take-out agent") === true);
    soft(new Set(takeOut.map((entry) => entry.job)).size, `the take-out ran in more than one pulse\n${tail(result.output, 15)}`).toBeLessThanOrEqual(1);
    soft(takeOut.some((entry) => entry.kind === "model.call"), "no take-out agent ran").toBe(true);
    soft(takeOut.filter((entry) => entry.kind === "tool.call" && entry.tool === "bash").length, "the take-out ran a shell").toBe(0);
    const times = takeOut.map((entry) => Date.parse(entry.ts)).sort((a, b) => a - b);
    // Its 30 seconds, and the model call it was in when they ran out.
    if (times.length > 1) soft(times.at(-1)! - times[0]!, "the take-out took far longer than its 30 seconds").toBeLessThan(90_000);
    // The person's repository and files: never read into the work, never written.
    soft(persons(app), "the person's file, the ignored bundle or their git repository changed").toBe(before);

    const landed = entries.some((entry) => entry.kind === "job.finished" && entry.landed === true);
    if (result.code === 0 && landed) {
      soft(existsSync(join(app, TAKE_OUT_FILE)), "the take-out is still waiting after the rebuild landed").toBe(false);
      // One pulse, one commit per changed history. The marker always changes in the records history;
      // the application history has no commit if the rebuild produced byte-identical files.
      const subject = "take out and build again: tally";
      const commits = entries.filter((entry) => entry.kind === "history.committed" && entry.subject === subject);
      const first = takeOut[0]?.job;
      soft(first, "the take-out has no pulse").toBeDefined();
      soft(entries.some((entry) => entry.job === first && entry.kind === "job.finished" && entry.landed), "the take-out pulse did not land").toBe(true);
      soft([...new Set(commits.map((entry) => entry.job))], "the take-out and build landed in different pulses").toEqual([first]);
      const subjects = (name: string, head: string) => history(name, "log", "--reverse", "--format=%s", `${head}..HEAD`).split("\n").filter(Boolean);
      const records = subjects(".plaingit", recordsHead);
      soft(records.filter((line) => line.startsWith("take out")), "the records must land exactly once").toEqual([subject]);
      const application = subjects("history", codeHead);
      const builds = entries.filter((entry) => entry.kind === "job.finished" && entry.landed);
      soft(application.length, "more application commits than landed pulses").toBeLessThanOrEqual(builds.length);
      const codeCommits = application.filter((line) => line.startsWith("take out"));
      if (application.length === builds.length) soft(application[0], "the first build must include the take-out").toBe(subject);
      if (codeCommits.length) soft(codeCommits, "the application take-out must land with its build once").toEqual([subject]);
      const expected = codeCommits.length ? [basename(app), "build-into"] : ["build-into"];
      soft(commits.map((entry) => entry.module).sort(), "the ledger must match the commits in both histories").toEqual(expected.sort());
      const map = codeMapOf(drift(plain.dir, "tally.plain"));
      soft(Object.keys(map).sort(), "the code map after the rebuild").toEqual(SPECS);
      soft(Object.values(map).flatMap((entries) => Object.keys(entries)).filter((file) => !existsSync(join(app, file))), "the rebuilt code map names files that are not there").toEqual([]);
      soft(drift(plain.dir, "tally.plain").find((report) => report.module === "tally")?.code, "tally is not built after the rebuild").toBeNull();
    } else {
      await e2e.note(`the rebuild did not land whole (exit ${result.code}):\n${tail(result.output, 15)}`);
      // The rebuild still to do; and when not even its first pulse landed, neither did the take-out: the code as it was,
      // and the drift still showing both functional specs built where the code map says.
      soft(existsSync(join(app, TAKE_OUT_FILE)), "the rebuild that did not land is no longer waiting").toBe(true);
      if (!entries.some((entry) => entry.kind === "history.committed" && entry.subject.startsWith("take out"))) {
        soft(snapshot(app, [".git", ".turri", "plain", "dist", ".venv", "__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache"]), "the take-out stayed though its build did not land").toEqual(code);
        soft(Object.keys(codeMapOf(drift(plain.dir, "tally.plain"))).sort(), "the code map changed though nothing landed").toEqual(SPECS);
      }
    }
    // While it ran, turri refused the history reads the build agent tried, if it tried: never anything else was let through.
    const refused = entries.flatMap((entry) => (entry.kind === "command.refused" ? [entry.rule] : []));
    if (refused.includes("history")) await e2e.note("the build agent reached for git's history, and was refused");
    e2e.expectWithinBudget();
  });
});
