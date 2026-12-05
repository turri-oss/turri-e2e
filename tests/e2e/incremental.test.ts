import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "vitest";
import { tail } from "../../src/commands.ts";
import { useE2E, type E2E } from "../../src/e2e.ts";
import { expectPromisesKept } from "../../src/invariants.ts";
import { waitUntil } from "../../src/processes.ts";
import { changedFiles, editFile, listFiles, removeFile, snapshot, type Project } from "../../src/project.ts";
import { drift, driftCases, ledgerRunOf, lineage, moduleDir, pulseCases, runEntries } from "../../src/read.ts";
import { built, COUNT_CHARS, COUNT_WORDS, osSandbox, pulseUnderWay, TALLY } from "./shared.ts";

/**
 * A change to ***plain after the code is built regenerates what changed and nothing else. Each test builds tally
 * first, then changes its ***plain as a person would, and checks the plan - from the drift, before the run - and what
 * the run's pulses were queued to do. The plan is the harness's: it holds whatever the model writes.
 */

describe("incremental changes", () => {
  test.concurrent("a changed functional spec gets a patch pulse, and only it", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = await built(e2e);
    if (project === undefined) return;
    editFile(project, "tally.plain", (text) => text.replace(COUNT_WORDS, `${COUNT_WORDS} Text that is empty, or only whitespace, has \`0\` words.`));

    ctx.expect.soft(driftCases(drift(project.dir, "tally.plain")), "the drift's plan for one functional spec changed").toEqual({ add: [], patch: ["tally:count-words"], delete: [], again: [] });
    const { runs } = await e2e.regenerateAndCheck(project, ["tally.plain"], TALLY, { before: e2e.snapshot(project) });
    ctx.expect.soft(pulseCases(runs.flatMap((run) => run.view?.pulses ?? [])), "what the pulses were queued to regenerate").toEqual({ add: [], patch: ["tally:count-words"], delete: [], again: [] });
    e2e.expectWithinBudget();
  });

  test.concurrent("a deleted functional spec goes out of the record", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = await built(e2e);
    if (project === undefined) return;
    editFile(project, "tally.plain", (text) => text.replace(/\n# count-lines\n[^\n]*\n?/, "\n"));
    removeFile(project, join("tests", "tally", "count-lines.plain"));

    ctx.expect.soft(driftCases(drift(project.dir, "tally.plain")), "the drift's plan for one functional spec deleted").toEqual({ add: [], patch: [], delete: ["tally:count-lines"], again: [] });
    const { runs } = await e2e.regenerateAndCheck(project, ["tally.plain"], TALLY, { before: e2e.snapshot(project) });
    ctx.expect.soft(pulseCases(runs.flatMap((run) => run.view?.pulses ?? [])), "what the pulses were queued to regenerate").toEqual({ add: [], patch: [], delete: ["tally:count-lines"], again: [] });
    e2e.expectWithinBudget();
  });

  test.concurrent("a renamed func-id is renamed in the records alone, the code untouched", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = await built(e2e);
    if (project === undefined) return;
    editFile(project, "tally.plain", (text) => text.replace("\n# count-words\n", "\n# word-count\n"));
    editFile(project, join("tests", "tally", "count-words.plain"), (text) => text.replace("func_id: count-words", "func_id: word-count"));

    const planned = drift(project.dir, "tally.plain");
    ctx.expect.soft(driftCases(planned), "a pure rename is no work for an agent").toEqual({ add: [], patch: [], delete: [], again: [] });
    ctx.expect.soft(planned.flatMap((report) => report.renames ?? []).join("\n"), "the drift names the rename").toMatch(/count-words[\s\S]*word-count/);

    // The code, but turri's records of it: what the rename may not touch.
    const code = join(moduleDir(project.dir, "tally"), "code");
    const records = (path: string) => /(^|\/)\.turri[^/]*$/.test(path) || path === ".venv" || path.startsWith(".venv/") || path.includes("__pycache__");
    const codeBefore = snapshot(code, []);
    const { runs } = await e2e.regenerateAndCheck(project, ["tally.plain"], TALLY, { before: e2e.snapshot(project) });

    const entries = runs.flatMap((run) => run.entries);
    ctx.expect.soft(
      entries.filter((entry) => entry.kind === "loop.renamed").map((entry) => (entry.kind === "loop.renamed" ? `${entry.what} ${entry.from} -> ${entry.to}` : "")),
      "the ledger records the rename",
    ).toEqual([ctx.expect.stringMatching(/^func-id \S*count-words -> \S*word-count$/)]);
    ctx.expect.soft(pulseCases(runs.flatMap((run) => run.view?.pulses ?? [])), "a pure rename queued work for an agent").toEqual({ add: [], patch: [], delete: [], again: [] });
    // With conformance off as with it on: nothing is regenerated for a rename - no pulse at all.
    ctx.expect.soft(runs.flatMap((run) => (run.view?.pulses ?? []).map((pulse) => `${pulse.id} (${pulse.queued?.title ?? pulse.queued?.summary ?? ""})`)), "a pure rename started a pulse").toEqual([]);
    const codeAfter = snapshot(code, []);
    const changed = [...new Set([...codeBefore.keys(), ...codeAfter.keys()])].filter((file) => !records(file) && codeBefore.get(file) !== codeAfter.get(file));
    ctx.expect.soft(changed, "the rename changed the code").toEqual([]);
    e2e.expectWithinBudget();
  });
});

describe("more of the work loop", () => {
  test.concurrent("an added functional spec gets an add pulse, and only it", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = await built(e2e);
    if (project === undefined) return;
    editFile(project, "tally.plain", (text) => `${text.trimEnd()}\n${COUNT_CHARS}`);

    ctx.expect.soft(driftCases(drift(project.dir, "tally.plain")), "the drift's plan for one functional spec added").toEqual({ add: ["tally:count-chars"], patch: [], delete: [], again: [] });
    const { runs } = await e2e.regenerateAndCheck(project, ["tally.plain"], TALLY, { before: e2e.snapshot(project) });
    ctx.expect.soft(pulseCases(runs.flatMap((run) => run.view?.pulses ?? [])), "what the pulses were queued to regenerate").toEqual({ add: ["tally:count-chars"], patch: [], delete: [], again: [] });
    e2e.expectWithinBudget();
  });

  test.concurrent("several changes at once - one changed, one added, one deleted - are regenerated as planned", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = await built(e2e);
    if (project === undefined) return;
    editFile(project, "tally.plain", (text) =>
      `${text
        .replace(COUNT_WORDS, `${COUNT_WORDS} Text that is empty, or only whitespace, has \`0\` words.`)
        .replace(/\n# count-lines\n[^\n]*\n?/, "\n")
        .trimEnd()}\n${COUNT_CHARS}`,
    );
    removeFile(project, join("tests", "tally", "count-lines.plain"));

    const planned = { add: ["tally:count-chars"], patch: ["tally:count-words"], delete: ["tally:count-lines"], again: [] };
    ctx.expect.soft(driftCases(drift(project.dir, "tally.plain")), "the drift's plan for the three changes").toEqual(planned);
    const { runs } = await e2e.regenerateAndCheck(project, ["tally.plain"], TALLY, { before: e2e.snapshot(project) });
    ctx.expect.soft(pulseCases(runs.flatMap((run) => run.view?.pulses ?? [])), "what the pulses were queued to regenerate").toEqual(planned);
    e2e.expectWithinBudget();
  });

  test.concurrent("a functional spec named to regenerate again is rebuilt, and nothing else", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = await built(e2e);
    if (project === undefined) return;
    ctx.expect.soft(driftCases(drift(project.dir, "tally.plain")), "built, and the drift is not nil").toEqual({ add: [], patch: [], delete: [], again: [] });
    const { runs } = await e2e.regenerateAndCheck(project, ["tally.plain", "tally:count-words"], TALLY, { before: e2e.snapshot(project) });
    ctx.expect.soft(pulseCases(runs.flatMap((run) => run.view?.pulses ?? [])), "what the pulses were queued to regenerate").toEqual({ add: [], patch: [], delete: [], again: ["tally:count-words"] });
    e2e.expectWithinBudget();
  });

  test.concurrent("--from-scratch regenerates the module anew, its lineage keeping what it had", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = await built(e2e);
    if (project === undefined) return;
    const before = lineage(project.dir, "tally");
    const { outcome } = await e2e.regenerateAndCheck(project, ["tally.plain", "--from-scratch"], TALLY, { before: e2e.snapshot(project) });
    const after = lineage(project.dir, "tally");
    ctx.expect.soft(before.filter((commit) => !after.some((kept) => kept.hash === commit.hash)).map((commit) => commit.subject), "commits the lineage lost").toEqual([]);
    if (outcome === "completed") ctx.expect.soft(after.length, "regenerated from scratch, and no commit was added").toBeGreaterThan(before.length);
    e2e.expectWithinBudget();
  });
});

describe("changes that are not to a functional spec", () => {
  test.concurrent("a changed definition patches the functional specs that use it, and only those", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = await built(e2e);
    if (project === undefined) return;
    // :Tally: is used by count-lines alone - count-words names the command, never the concept.
    editFile(project, "tally.plain", (text) => text.replace("- :Tally: is the command-line tool `tally`.", "- :Tally: is the command-line tool `tally`. What goes wrong it writes to standard error, never to standard output."));

    const planned = { add: [], patch: ["tally:count-lines"], delete: [], again: [] };
    ctx.expect.soft(driftCases(drift(project.dir, "tally.plain")), "the drift's plan for a definition changed").toEqual(planned);
    const { runs } = await e2e.regenerateAndCheck(project, ["tally.plain"], TALLY, { before: e2e.snapshot(project) });
    ctx.expect.soft(pulseCases(runs.flatMap((run) => run.view?.pulses ?? [])), "what the pulses were queued to regenerate").toEqual(planned);
    e2e.expectWithinBudget();
  });

  test.concurrent("an implementation req added is regenerated, with no functional spec to add or patch", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = await built(e2e);
    if (project === undefined) return;
    editFile(project, "tally.plain", (text) =>
      text.replace("***functional specs***", "***implementation reqs***\n\n- :Tally: depends on nothing but Python's standard library at run time.\n\n***functional specs***"),
    );
    const planned = drift(project.dir, "tally.plain");
    ctx.expect.soft(planned.some((report) => report.code !== null && report.code !== undefined), "an implementation req added, and the drift has nothing to regenerate").toBe(true);
    ctx.expect.soft(driftCases(planned), "an implementation req added names functional specs to regenerate").toEqual({ add: [], patch: [], delete: [], again: [] });
    const { runs } = await e2e.regenerateAndCheck(project, ["tally.plain"], TALLY, { before: e2e.snapshot(project) });
    ctx.expect.soft(pulseCases(runs.flatMap((run) => run.view?.pulses ?? [])), "what the pulses were queued to regenerate").toEqual({ add: [], patch: [], delete: [], again: [] });
    ctx.expect.soft(runs.reduce((sum, run) => sum + (run.report?.pulses.counts.total ?? 0), 0), "an implementation req added, and no pulse regenerated it").toBeGreaterThan(0);
    e2e.expectWithinBudget();
  });

  test.concurrent("a functional spec named by its number is refused, told to name its func-id, and nothing is written or spent", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = await built(e2e);
    if (project === undefined) return;
    // `turri regenerate <file.plain> 2`, as the docs gave it when functional specs were numbered: tally's second,
    // count-lines. A functional spec is named `<module>:<func-id>`, never by its number.
    const everything = snapshot(project.dir, []);
    const before = e2e.snapshot(project);
    const run = await e2e.regenerate(project, ["tally.plain", "2"], { happyPath: false });
    await expectPromisesKept(ctx.expect, project, run, TALLY, { before, expect: { refused: true } });
    const why = `\n${tail(run.result.output, 15)}`;
    ctx.expect.soft(run.report?.outcome.status, `turri regenerate tally.plain 2 was not refused${why}`).toBe("refused");
    ctx.expect.soft(run.result.code, `refused, and turri did not exit 1${why}`).toBe(1);
    ctx.expect.soft(run.report?.outcome.error ?? "", "the refusal does not say to name it tally:count-lines").toContain("tally:count-lines");
    // Nothing written - the code, its history, turri's scratch, the export - and no model called.
    ctx.expect.soft(changedFiles(everything, snapshot(project.dir, [])), "the refused run wrote files in the project").toEqual([]);
    ctx.expect.soft(existsSync(run.buildDir), `the refused run made the build folder ${run.buildDir}`).toBe(false);
    ctx.expect.soft(run.report?.usage.total.llm_calls, "the refused run called a model").toBe(0);
    ctx.expect.soft(run.entries.filter((entry) => entry.kind === "model.call").length, "the ledger holds a model call of the refused run").toBe(0);
  });
});

/** An edit of tally.plain the test made: what it wrote, and the instants either side of writing it. */
interface Edit {
  text: string;
  from: number;
  to: number;
}

/**
 * How long an agent's command must have run before an edit, and on after it, to have run across it: the audit looks
 * at the project as the command starts and as it ends, a little inside the tool call the ledger times.
 */
const ACROSS_MARGIN_MS = 150;

/**
 * Add count-chars to tally.plain while a pulse is under way, as a person in an editor would, and keep editing it - a
 * blank line more at its end each time, so each edit is a change and none changes what turri plans - until the ledger
 * shows one of the agents' commands ran across an edit: a `bash` tool call that started before it and ended after it.
 * Each edit is written beside the project and renamed into place, so turri never reads it half-written. Gives every
 * edit, and the one a command ran across - undefined when the run ended first.
 */
async function editAcrossACommand(e2e: E2E, project: Project, pid: number, exited: () => boolean): Promise<{ edits: Edit[]; across: Edit | undefined }> {
  const path = join(project.dir, "tally.plain");
  const next = join(project.root, "tally.plain.next");
  const added = `${readFileSync(path, "utf8").trimEnd()}\n${COUNT_CHARS}`;
  const edits: Edit[] = [];
  let across: Edit | undefined;
  await waitUntil(
    () => {
      if (exited()) return true;
      const run = ledgerRunOf(project.dir, pid);
      const commands = (run !== undefined ? runEntries(project.dir, run) : []).flatMap((entry) =>
        entry.kind === "tool.call" && entry.tool === "bash" ? [{ from: Date.parse(entry.ts) - entry.ms, to: Date.parse(entry.ts) }] : [],
      );
      across = edits.find((edit) => commands.some((command) => command.from + ACROSS_MARGIN_MS < edit.from && edit.to + ACROSS_MARGIN_MS < command.to));
      if (across !== undefined) return true;
      const text = `${added}${"\n".repeat(edits.length)}`;
      writeFileSync(next, text);
      const from = Date.now();
      renameSync(next, path);
      edits.push({ text, from, to: Date.now() });
      return false;
    },
    { timeoutMs: 20 * 60_000, everyMs: 250, signal: e2e.ctx.signal },
  );
  return { edits, across };
}

/** What the audit kept of a project file before it put it back: each `.turri/put-back/<time>/<file>`'s text. */
function keptCopies(project: Project, file: string): string[] {
  const dir = join(project.dir, ".turri", "put-back");
  return listFiles(dir)
    .filter((path) => path.slice(path.indexOf("/") + 1) === file)
    .map((path) => readFileSync(join(dir, path), "utf8"));
}

describe("a ***plain change made during a run", () => {
  test.concurrent("is regenerated in the same run, once the pulse under way ends", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli");
    // Behind an OS sandbox, a change where the command could write nothing is not its: the audit leaves it. With none,
    // it cannot tell the person's edit from the command's: it puts it back, keeping what the file held first.
    const sandbox = await osSandbox(e2e, project);
    const under = await e2e.startRegenerate(project, ["tally.plain"]);
    let exited = false;
    void under.running.done.then(() => (exited = true));
    if (!(await pulseUnderWay(e2e, project, under.running.pid, () => exited))) {
      await e2e.note("the run ended before a pulse was under way: nothing to change during it");
      return;
    }
    const { edits, across } = await editAcrossACommand(e2e, project, under.running.pid, () => exited);
    // As the person left it - with no sandbox, as the audit after the command that ran across it put it back.
    const before = e2e.snapshot(project);
    const run = await under.ended;
    const now = readFileSync(join(project.dir, "tally.plain"), "utf8");
    const audits = run.entries.flatMap((entry) => (entry.kind === "audit.putBack" ? [entry] : []));
    if (edits.length === 0) await e2e.note("the run ended before tally.plain was edited: nothing changed during it");
    else if (across === undefined) await e2e.note(`the run ended before an agent's command ran across one of the ${edits.length} edits: the audit never met one`);
    // The person's edit is theirs. Behind a sandbox - or where no command ran across it - nothing turri does undoes it.
    if (edits.length > 0 && (sandbox.up || across === undefined)) {
      ctx.expect.soft(now, `turri changed tally.plain from the edit the person made during the run (OS sandbox: ${sandbox.said})`).toBe(edits.at(-1)?.text);
    }
    if (across !== undefined && sandbox.up) {
      ctx.expect.soft(audits.reduce((sum, audit) => sum + (audit.others ?? 0), 0), "an agent's command ran across the person's edit, and the audit did not leave it as someone else's").toBeGreaterThan(0);
    }
    if (across !== undefined && !sandbox.up) {
      // With no sandbox to say whose it was, the edit is put back - but nothing of the person's is lost.
      ctx.expect.soft(keptCopies(project, "tally.plain").some((text) => edits.some((edit) => edit.text === text)), `with no OS sandbox (${sandbox.said}), the edit put back is not kept in .turri/put-back/<time>/tally.plain`).toBe(true);
      ctx.expect.soft(audits.reduce((sum, audit) => sum + (audit.kept ?? 0), 0), "the audit put back the person's edit, and does not say it kept it").toBeGreaterThan(0);
    }
    // Exit 0 only when the code is regenerated from the spec as it is now - the change included, where it stayed.
    const outcome = await expectPromisesKept(ctx.expect, project, run, TALLY, { before });
    // A run that completed built the change: a pulse that failed for good halts its module, and nothing more is planned
    // there - the change included - until the person asks again (a provider down, as the network went once).
    if (outcome === "completed" && now.includes("# count-chars")) ctx.expect.soft(pulseCases(run.view?.pulses ?? []).add, "the change made during the run was never queued").toContain("tally:count-chars");
    await e2e.judge(outcome, run);
    e2e.expectWithinBudget();
  });
});

describe("turri regenerate --dry-run", () => {
  test.concurrent("plans the work and prints the next pulse's prompt, changing nothing", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli");
    // Everything but turri's scratch - the project's and the modules': a dry run writes no code, no history and no record.
    const scratch = [".turri", "plain_modules/.turri"];
    const before = snapshot(project.dir, scratch);
    const result = await e2e.turri(project, ["regenerate", "tally.plain", "--dry-run"], { heavy: true });
    ctx.expect.soft(result.code, `the dry run failed:\n${tail(result.output)}`).toBe(0);
    ctx.expect.soft(result.output, "the dry run printed no prompt for the next pulse").toMatch(/count-words|count-lines/);
    ctx.expect.soft(changedFiles(before, snapshot(project.dir, scratch)), "the dry run changed files outside turri's scratch").toEqual([]);
    ctx.expect.soft(lineage(project.dir, "tally"), "the dry run made history").toEqual([]);
  });
});
