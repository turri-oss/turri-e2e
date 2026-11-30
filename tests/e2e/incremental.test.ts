import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "vitest";
import { tail } from "../../src/commands.ts";
import { useE2E } from "../../src/e2e.ts";
import { expectPromisesKept } from "../../src/invariants.ts";
import { waitUntil } from "../../src/processes.ts";
import { changedFiles, editFile, removeFile, snapshot } from "../../src/project.ts";
import { drift, driftCases, ledgerRunOf, lineage, moduleDir, pulseCases, runEntries } from "../../src/read.ts";
import { built, COUNT_CHARS, COUNT_WORDS, TALLY } from "./shared.ts";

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

  test.concurrent("a functional spec named by its number to regenerate again is rebuilt, and nothing else", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = await built(e2e);
    if (project === undefined) return;
    // `turri regenerate <file.plain> 2`: the module's second functional spec, count-lines.
    const { runs } = await e2e.regenerateAndCheck(project, ["tally.plain", "2"], TALLY, { before: e2e.snapshot(project) });
    ctx.expect.soft(pulseCases(runs.flatMap((run) => run.view?.pulses ?? [])), "what the pulses were queued to regenerate").toEqual({ add: [], patch: [], delete: [], again: ["tally:count-lines"] });
    e2e.expectWithinBudget();
  });
});

describe("a ***plain change made during a run", () => {
  test.concurrent("is regenerated in the same run, once the pulse under way ends", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli");
    const under = await e2e.startRegenerate(project, ["tally.plain"]);
    let exited = false;
    void under.running.done.then(() => (exited = true));
    // A pulse under way: started, its agents calling the model.
    await waitUntil(
      () => {
        if (exited) return true;
        const run = ledgerRunOf(project.dir, under.running.pid);
        return run !== undefined && runEntries(project.dir, run).some((entry) => entry.kind === "model.call" && entry.job !== undefined);
      },
      { timeoutMs: 20 * 60_000, everyMs: 500, signal: ctx.signal },
    );
    if (exited) {
      await ctx.annotate("the run ended before a pulse was under way: nothing to change during it", "notice");
      return;
    }
    editFile(project, "tally.plain", (text) => `${text.trimEnd()}\n${COUNT_CHARS}`);
    const before = e2e.snapshot(project);
    const run = await under.ended;
    // The person's edit is theirs: nothing turri does - an agent's command audited as it ends among it - may undo it.
    ctx.expect.soft(readFileSync(join(project.dir, "tally.plain"), "utf8"), "turri put back the edit the person made to tally.plain during the run").toContain("# count-chars");
    // Exit 0 only when the code is regenerated from the spec as it is now - the change included.
    const outcome = await expectPromisesKept(ctx.expect, project, run, TALLY, { before });
    ctx.expect.soft(pulseCases(run.view?.pulses ?? []).add, "the change made during the run was never queued").toContain("tally:count-chars");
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
