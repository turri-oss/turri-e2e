import { describe, test } from "vitest";
import { tail } from "../../src/commands.ts";
import { useE2E, type E2E } from "../../src/e2e.ts";
import { appendConfig, changedFiles, editFile, snapshot, type Project } from "../../src/project.ts";
import { settings } from "../../src/settings.ts";
import { COUNT_WORDS } from "./shared.ts";

/**
 * What the command line refuses before it spends anything: ***plain that does not parse, a config that does not, an
 * option a command does not take, a build folder that would be overwritten, a model the provider does not have. Each is
 * checked by what turri says, its exit code, and the project as it was - every file of it, turri's scratch included,
 * since nothing was started. None of these calls a model to write code; they run without a slot.
 */

/** Every file of the project, nothing left out: a refusal writes nothing at all. */
const everything = (project: Project) => snapshot(project.dir, []);

/** A functional spec of tally's given twice: ***plain that does not parse. */
const twice = (project: Project) => editFile(project, "tally.plain", (text) => `${text.trimEnd()}\n\n# count-words\n${COUNT_WORDS}\n`);

async function expectRefused(e2e: E2E, project: Project, args: string[], said: RegExp, what: string): Promise<void> {
  const before = everything(project);
  const result = await e2e.turri(project, args);
  const why = `\n${tail(result.output, 15)}`;
  e2e.ctx.expect.soft(result.code, `${what}: turri ${args.join(" ")} was not refused${why}`).not.toBe(0);
  e2e.ctx.expect.soft(result.output, `${what}: turri ${args.join(" ")} does not say why it refused`).toMatch(said);
  e2e.ctx.expect.soft(changedFiles(before, everything(project)), `${what}: turri ${args.join(" ")} was refused, and wrote files`).toEqual([]);
}

describe("the command line", () => {
  test.concurrent("turri parse passes every fixture's ***plain, and fails ***plain that does not parse, saying where", async (ctx) => {
    const e2e = useE2E(ctx);
    const fixtures: Array<[string, string[]]> = [
      ["cli", ["tally.plain"]],
      ["chain", ["app.plain", "base.plain"]],
      ["backend", ["greeter.plain"]],
      ["hello", ["hello.plain"]],
      ["duo", ["counter.plain", "shout.plain"]],
      ["based", ["tally.plain"]],
    ];
    for (const [fixture, files] of fixtures) {
      const project = e2e.project(fixture);
      for (const file of files) {
        const parsed = await e2e.turri(project, ["parse", file]);
        ctx.expect.soft(parsed.code, `the ${fixture} fixture's ${file} does not parse:\n${tail(parsed.output)}`).toBe(0);
      }
    }

    const duplicate = e2e.project("cli");
    twice(duplicate);
    await expectRefused(e2e, duplicate, ["parse", "tally.plain"], /count-words[\s\S]*line \d+|line \d+[\s\S]*count-words/, "a func-id given twice");

    const missing = e2e.project("cli");
    editFile(missing, "tally.plain", (text) => text.replace("---\nimport:", "---\nrequires:\n  - nowhere\nimport:"));
    await expectRefused(e2e, missing, ["parse", "tally.plain"], /nowhere/, "a module required that does not exist");
  });

  test.concurrent("***plain that does not parse is regenerated from nothing: the run is refused, and nothing is written", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli");
    twice(project);
    await expectRefused(e2e, project, ["regenerate", "tally.plain", "--start-over"], /does not parse/, "***plain that does not parse");
  });

  test.concurrent("a config.turri.yaml that does not parse stops a run before it starts, and turri doctor names its line", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli");
    // The usual way in: a key set twice, a second config pasted under the first.
    appendConfig(project, "debug: false");
    await expectRefused(e2e, project, ["regenerate", "tally.plain", "--start-over"], /config\.turri\.yaml, line \d+: debug is set twice/, "a config that does not parse");
    const doctor = await e2e.turri(project, ["doctor", "--no-models"]);
    ctx.expect.soft(doctor.code, `turri doctor passed a config that does not parse:\n${tail(doctor.output)}`).toBe(1);
    ctx.expect.soft(doctor.output, "turri doctor does not mark the config ✗, naming its line").toMatch(/✗\s+Config\s+config\.turri\.yaml, line \d+: debug is set twice/);
  });

  test.concurrent("an option a command does not take is refused, not ignored, and nothing is written", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli");
    // An option no command takes, and options of other commands: each refused where it is not the command's.
    const asked: string[][] = [
      ["regenerate", "tally.plain", "--no-such-option"],
      ["conform", "tally.plain", "--no-such-option"],
      ["launch", "tally.plain", "--no-such-option"],
      ["drift", "tally.plain", "--no-such-option"],
      ["drift", "tally.plain", "--start-over"],
      ["parse", "tally.plain", "--from-scratch"],
      ["lineage", "tally", "--no-such-option"],
    ];
    for (const args of asked) await expectRefused(e2e, project, args, /--no-such-option|--start-over|--from-scratch/, `an option ${args[0]} does not take`);
  });

  test.concurrent("a build folder that holds the project, or lies inside plain_modules, is refused before anything is built", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli");
    await expectRefused(e2e, project, ["regenerate", "tally.plain", "--start-over", "--build-dir", "."], /holds the project/, "a build folder that holds the project");
    await expectRefused(e2e, project, ["regenerate", "tally.plain", "--start-over", "--build-dir", "plain_modules/out"], /inside plain_modules/, "a build folder inside plain_modules");
  });

  test.concurrent("turri doctor marks a model the provider does not have ✗, before a run spends anything", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("hello");
    const missing = "amazon-bedrock/global.anthropic.claude-e2e-no-such-model:low";
    const doctor = await e2e.turri(project, ["doctor", "--harness-model", settings.harnessModel, "--coding-model", missing]);
    ctx.expect.soft(doctor.code, `turri doctor passed a model the provider does not have:\n${tail(doctor.output)}`).toBe(1);
    ctx.expect.soft(doctor.output, "turri doctor does not mark the missing model ✗, by its name").toMatch(/✗[^\n]*\n?[^\n]*claude-e2e-no-such-model|claude-e2e-no-such-model[^\n]*✗/);
  });
});
