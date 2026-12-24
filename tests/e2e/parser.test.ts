import { rmSync } from "node:fs";
import { join } from "node:path";
import {
  baseOrder,
  checkPlainFile,
  checkPlainTargets,
  conceptsOf,
  highlightLines,
  iterateFunctionalSpecs,
  locateDiffLines,
  plainFileParser,
  plainGraph,
  resolveTemplateDirs,
  roleOf,
  type CheckResult,
} from "@turri-dev/core/plain";
import { describe, test } from "vitest";
import { useE2E, type E2E } from "./library.ts";
import { changedFiles, editFile, snapshot, writeFile, type Project } from "../../src/project.ts";

// A host opens a module by path, without changing the process directory or starting a session.
function parse(project: Project, file: string, testDir = "tests") {
  const dirs = resolveTemplateDirs(join(project.dir, file));
  const [name, tree, bases] = plainFileParser(file, dirs, { testDir: join(project.dir, testDir) });
  return { name, bases, tree, behaviours: [...iterateFunctionalSpecs(tree)] };
}

async function parseJson(e2e: E2E, project: Project, target: string, exit: number, ...options: string[]): Promise<CheckResult[]> {
  const result = await e2e.turri(project, ["parse", target, "--json", ...options]);
  e2e.ctx.expect.soft(result.code, result.output).toBe(exit);
  return JSON.parse(result.output);
}

const greeting = (body: string) => `***implementation reqs***\n\n- Python.\n\n***functional specs***\n\n# greet\n${body}\n`;
const scenarios = (id: string, body: string) => `---\nmodule: hello\nfunc_id: ${id}\n---\n\n${body}\n`;

describe("reading a memento through the public parser", () => {
  test.concurrent("the CLI and SDK bind scenarios by identity and keep later behaviour out of earlier context", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("hello", { "test-dir": "examples" });
    writeFile(project, "hello.plain", greeting("Say hello.\n\n# leave\nSay goodbye.\n\n# pause\nWait."));
    // File names deliberately disagree with their contents. Scenario IDs are local to a functional spec.
    writeFile(project, "examples/hello/leave.plain", scenarios("greet", "***conformance tests***\n\n# normal\nPrint hello."));
    writeFile(project, "examples/hello/greet.plain", scenarios("leave", "***acceptance tests***\n\n# normal\nPrint goodbye."));
    const before = snapshot(project.dir, []);
    const expected = [
      { funcId: "greet", conformance: 1, acceptance: 0, testPlainFiles: ["examples/hello/leave.plain"] },
      { funcId: "leave", conformance: 0, acceptance: 1, testPlainFiles: ["examples/hello/greet.plain"] },
      { funcId: "pause", conformance: 0, acceptance: 0, testPlainFiles: [] },
    ];
    const check = { ok: true, moduleName: "hello", functionalSpecs: expected };
    ctx.expect.soft(checkPlainFile(join(project.dir, "hello.plain"))).toMatchObject(check);
    ctx.expect.soft(await parseJson(e2e, project, "hello.plain", 0)).toMatchObject([check]);
    const { behaviours } = parse(project, "hello.plain", "examples");
    ctx.expect.soft(behaviours.map(({ funcId, mementoSections: m }) => [funcId, m["functional specs"], m.conformance_tests, m.acceptance_tests])).toEqual([
      ["greet", ["Say hello."], [{ id: "normal", text: "Print hello." }], []],
      ["leave", ["Say hello.", "Say goodbye."], [], [{ id: "normal", text: "Print goodbye." }]],
      ["pause", ["Say hello.", "Say goodbye.", "Wait."], [], []],
    ]);
    ctx.expect.soft(changedFiles(before, snapshot(project.dir, []))).toEqual([]);
  });

  test.concurrent("a three-module chain inherits behaviour while imports supply vocabulary and requirements", (ctx) => {
    const project = useE2E(ctx).project("chain");
    writeFile(project, "template/terms.plain", "***definitions***\n\n- :Label: is a heading.\n\n***implementation reqs***\n\n- Use UTF-8.\n");
    writeFile(project, "summary.plain", "---\nbase: app\nimports: terms\n---\n\n***functional specs***\n\n# summarise\nPrint a :Label:.\n");
    const { name, bases, tree, behaviours } = parse(project, "summary.plain");
    ctx.expect.soft(name).toBe("summary");
    ctx.expect.soft(bases).toEqual(["app"]);
    ctx.expect.soft(baseOrder(project.dir)).toEqual(["base", "app", "summary"].map((name) => join(project.dir, `${name}.plain`)));
    ctx.expect.soft(tree["base functional specs"]).toMatchObject([
      { module: "base", id: "count-words" },
      { module: "app", id: "count-lines" },
    ]);
    ctx.expect.soft(behaviours).toMatchObject([
      {
        funcId: "summarise",
        mementoSections: { definitions: ["- :Label: is a heading."], "implementation reqs": ["- Use UTF-8."], "functional specs": ["Print a :Label:."] },
      },
    ]);
  });

  test.concurrent("a consumer can use a base's exported concept but cannot depend on its private vocabulary", (ctx) => {
    const project = useE2E(ctx).project("chain");
    editFile(project, "base.plain", (text) => text.replace("***functional specs***", "- :Private: is internal.\n\n***functional specs***"));
    const file = join(project.dir, "app.plain");
    const visible = conceptsOf(file);
    ctx.expect.soft(visible).toContainEqual(ctx.expect.objectContaining({ concept: ":Tally:", module: "base" }));
    ctx.expect.soft(visible.map((item) => item.concept)).not.toContain(":Private:");
    ctx.expect.soft(checkPlainFile(file).ok).toBe(true);
    editFile(project, "app.plain", (text) => text.replace(":Tally:", ":Private:"));
    ctx.expect.soft(checkPlainFile(file)).toMatchObject({ ok: false, error: ctx.expect.stringContaining(":Private:") });
  });

  test.concurrent("an editor can navigate a concept to its definition and recover after a circular definition is fixed", (ctx) => {
    const project = useE2E(ctx).project("hello");
    const file = join(project.dir, "hello.plain");
    writeFile(project, "hello.plain", "***definitions***\n\n- :Greeting: uses :Name:.\n\n- :Name: uses :Greeting:.\n\n" + greeting("Print a :Greeting:."));
    const bad = checkPlainFile(file);
    ctx.expect.soft(bad.ok).toBe(false);
    ctx.expect.soft(bad.error).toMatch(/cycle/i);
    ctx.expect.soft(bad.error).toContain(":Name:");
    ctx.expect.soft(bad.error).toContain(":Greeting:");
    editFile(project, "hello.plain", (text) => text.replace("uses :Greeting:", "is a person's name"));
    const { behaviours } = parse(project, "hello.plain");
    ctx.expect.soft(behaviours[0]?.mementoSections.definitions).toEqual(["- :Name: is a person's name.", "- :Greeting: uses :Name:."]);
    const graph = plainGraph(project.dir);
    const definition = graph.items.find((item) => item.defines.includes(":Greeting:"));
    ctx.expect.soft(definition).toMatchObject({ file, line: 3 });
    ctx.expect.soft(graph.items.find((item) => item.funcId === "greet")?.uses).toContainEqual({ concept: ":Greeting:", definition: definition?.id });
  });

  test.concurrent("a host sees edited includes and can request either a code variable or its expanded value", (ctx) => {
    const project = useE2E(ctx).project("hello");
    writeFile(project, "hello.plain", greeting('Print {% include "message.md", word: "hello" %}.'));
    writeFile(project, "template/message.md", "{{ word | code_variable }}");
    const { tree, behaviours } = parse(project, "hello.plain");
    ctx.expect.soft(behaviours[0]).toMatchObject({ codeVariables: { word: "hello" }, mementoSections: { "functional specs": ["Print hello."] } });
    const [unexpanded] = iterateFunctionalSpecs(tree, false);
    ctx.expect.soft(unexpanded?.mementoSections["functional specs"]).toEqual(["Print {{ word }}."]);
    writeFile(project, "template/message.md", "a different greeting");
    ctx.expect.soft(parse(project, "hello.plain").behaviours[0]?.mementoSections["functional specs"]).toEqual(["Print a different greeting."]);
  });

  test.concurrent("comments and fenced examples cannot introduce phantom behaviours", (ctx) => {
    const project = useE2E(ctx).project("hello");
    const body = "Show this Markdown:\n\n> Author note only.\n\n```md\n# example\n***definitions***\n```\n\n# exit\nQuit.";
    writeFile(project, "hello.plain", greeting(body).replaceAll("\n", "\r\n"));
    const { behaviours } = parse(project, "hello.plain");
    ctx.expect.soft(behaviours.map((item) => item.funcId)).toEqual(["greet", "exit"]);
    const greetingText = behaviours[0]?.mementoSections["functional specs"][0];
    ctx.expect.soft(greetingText).toContain("# example");
    ctx.expect.soft(greetingText).not.toContain("Author note only");
  });

  test.concurrent("a missing linked resource can be supplied locally and its removal is visible without restarting", (ctx) => {
    const project = useE2E(ctx).project("hello");
    const file = join(project.dir, "hello.plain");
    writeFile(project, "hello.plain", greeting("Follow [the guide](guide.md)."));
    const resource = () => plainGraph(project.dir).items.find((item) => item.funcId === "greet")?.resources[0];
    ctx.expect.soft(checkPlainFile(file)).toMatchObject({ ok: false, error: ctx.expect.stringContaining("guide.md") });
    writeFile(project, "template/guide.md", "fallback");
    ctx.expect.soft(checkPlainFile(file).ok).toBe(true);
    ctx.expect.soft(resource()?.file).toBe(join(project.dir, "template", "guide.md"));
    writeFile(project, "guide.md", "local");
    ctx.expect.soft(resource()).toMatchObject({ text: "the guide", file: join(project.dir, "guide.md"), line: 8 });
    rmSync(join(project.dir, "guide.md"));
    rmSync(join(project.dir, "template", "guide.md"));
    ctx.expect.soft(checkPlainFile(file).ok).toBe(false);
    ctx.expect.soft(resource()?.file).toBeNull();
  });

  test.concurrent("link text cannot refer to different files in a behaviour and its scenarios", (ctx) => {
    const project = useE2E(ctx).project("hello");
    writeFile(project, "hello.plain", greeting("Print [the example](first.txt)."));
    writeFile(project, "first.txt", "Hello");
    writeFile(project, "second.txt", "Goodbye");
    writeFile(project, "tests/hello/cases.plain", scenarios("greet", "***acceptance tests***\n\n# output\nExpect [the example](second.txt)."));
    const result = checkPlainFile(join(project.dir, "hello.plain"));
    ctx.expect.soft(result.ok).toBe(false);
    const problems = result.problems?.join("\n");
    for (const detail of ["the example", "first.txt", "second.txt"]) ctx.expect.soft(problems).toContain(detail);
  });

  test.concurrent("the CLI resolves an extra template folder without letting it replace the standard library", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("hello");
    const extra = "shared templates";
    editFile(project, "hello.plain", (text) => text.replace("imports:", "imports:\n  - local"));
    writeFile(project, join(extra, "local.plain"), "***definitions***\n\n- :Locale: is a language.\n");
    ctx.expect.soft(checkPlainFile(join(project.dir, "hello.plain")).ok).toBe(false);
    ctx.expect.soft(await parseJson(e2e, project, "hello.plain", 0, "--template-dir", extra)).toMatchObject([{ ok: true }]);
    writeFile(project, join(extra, "stdlib", "cli", "python-argparse.plain"), "***implementation reqs***\n\n- Shadow the stack.\n");
    const [bad] = await parseJson(e2e, project, "hello.plain", 1, "--template-dir", extra);
    ctx.expect.soft(bad?.ok).toBe(false);
    ctx.expect.soft(bad?.error).toMatch(/stdlib\/cli\/python-argparse.*reserved/i);
  });
});

describe("diagnosing and editing a memento", () => {
  test.concurrent("a base cannot silently supply the implementation requirements of a new module", (ctx) => {
    const project = useE2E(ctx).project("chain");
    const file = join(project.dir, "app.plain");
    writeFile(project, "app.plain", "---\nbase: base\n---\n\n***functional specs***\n\n# count-lines\nCount lines.\n");
    const result = checkPlainFile(file);
    ctx.expect.soft(result.ok).toBe(false);
    ctx.expect.soft(result.error).toMatch(/implementation reqs/i);
    editFile(project, "app.plain", (text) => text.replace("base: base", "base: base\nimports: stdlib/cli/python-argparse"));
    ctx.expect.soft(checkPlainFile(file)).toMatchObject({ ok: true, baseModules: ["base"] });
  });

  test.concurrent("invalid behaviour and scenario IDs identify the heading an author must fix", (ctx) => {
    const project = useE2E(ctx).project("hello");
    const file = join(project.dir, "hello.plain");
    writeFile(project, "hello.plain", greeting("Say hello.").replace("# greet", "# Say Hello"));
    const badBehaviour = checkPlainFile(file);
    ctx.expect.soft(badBehaviour.ok).toBe(false);
    ctx.expect.soft(badBehaviour.error).toMatch(/line 7\b.*func-id.*Say Hello/i);
    writeFile(project, "hello.plain", greeting("Say hello."));
    writeFile(project, "tests/hello/greet.plain", scenarios("greet", "***conformance tests***\n\n# two--words\nPrint hello."));
    const badScenario = checkPlainFile(file);
    ctx.expect.soft(badScenario.ok).toBe(false);
    ctx.expect.soft(badScenario.error).toMatch(/line 8\b.*scenario-id.*two--words/i);
    editFile(project, "tests/hello/greet.plain", (text) => text.replace("two--words", "two-words"));
    ctx.expect.soft(checkPlainFile(file).ok).toBe(true);
  });

  test.concurrent("a scenario cannot use an undefined concept even when the module itself is valid", (ctx) => {
    const project = useE2E(ctx).project("hello");
    const file = join(project.dir, "hello.plain");
    const cases = "tests/hello/check.plain";
    writeFile(project, cases, scenarios("say-hello", "***acceptance tests***\n\n# welcome\n:Stranger: prints hello."));
    const result = checkPlainFile(file);
    ctx.expect.soft(result.ok).toBe(false);
    for (const detail of ["check.plain", "welcome", ":Stranger:"]) ctx.expect.soft(result.error).toContain(detail);
    editFile(project, cases, (text) => text.replace(":Stranger:", ":Hello:"));
    ctx.expect.soft(checkPlainFile(file).ok).toBe(true);
  });

  test.concurrent("a duplicate scenario across files names both files and a corrected scenario joins its behaviour", (ctx) => {
    const project = useE2E(ctx).project("hello");
    const file = join(project.dir, "hello.plain");
    const example = (id: string) => scenarios("say-hello", `***conformance tests***\n\n# ${id}\nPrint hello.`);
    writeFile(project, "tests/hello/b.plain", example("normal"));
    writeFile(project, "tests/hello/a.plain", example("normal"));
    const error = checkPlainFile(file);
    ctx.expect.soft(error.ok).toBe(false);
    for (const detail of ["normal", "a.plain", "b.plain"]) ctx.expect.soft(error.error).toContain(detail);
    writeFile(project, "tests/hello/b.plain", example("quiet"));
    const { behaviours } = parse(project, "hello.plain");
    ctx.expect.soft(behaviours[0]?.mementoSections.conformance_tests.map(({ id }) => id)).toEqual(["normal", "quiet"]);
  });

  test.concurrent("an absent scenario file means untested but an empty section points to the offending line", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("hello");
    const file = join(project.dir, "hello.plain");
    ctx.expect.soft(checkPlainFile(file)).toMatchObject({ ok: true, functionalSpecs: [{ funcId: "say-hello", testPlainFiles: [] }] });
    const cases = "tests/hello/cases.plain";
    writeFile(project, cases, scenarios("say-hello", "***acceptance tests***"));
    const [cli] = await parseJson(e2e, project, "hello.plain", 1);
    for (const result of [cli, checkPlainFile(file)]) {
      ctx.expect.soft(result).toMatchObject({ ok: false, errorType: "PlainSyntaxError" });
      ctx.expect.soft(result?.error).toContain("cases.plain");
      ctx.expect.soft(result?.error).toMatch(/line 6\b/);
      ctx.expect.soft(result?.error).toMatch(/acceptance tests.*no scenarios/i);
    }
    rmSync(join(project.dir, cases));
    ctx.expect.soft(checkPlainFile(file).ok).toBe(true);
  });

  test.concurrent("renaming a behaviour exposes a stale test binding until the test follows it", (ctx) => {
    const project = useE2E(ctx).project("hello");
    const file = join(project.dir, "hello.plain");
    const cases = "tests/hello/original.plain";
    writeFile(project, cases, scenarios("say-hello", "***acceptance tests***\n\n# welcome\nPrint hello."));
    ctx.expect.soft(checkPlainFile(file).ok).toBe(true);
    editFile(project, "hello.plain", (text) => text.replace("# say-hello", "# welcome-user"));
    const stale = checkPlainFile(file);
    ctx.expect.soft(stale.ok).toBe(false);
    ctx.expect.soft(stale.error).toContain("say-hello");
    ctx.expect.soft(stale.error).toContain("original.plain");
    editFile(project, cases, (text) => text.replace("say-hello", "welcome-user"));
    ctx.expect.soft(checkPlainFile(file)).toMatchObject({ ok: true, functionalSpecs: [{ funcId: "welcome-user", acceptance: 1 }] });
    const graph = plainGraph(project.dir);
    const item = graph.items.find((entry) => entry.funcId === "welcome-user");
    ctx.expect.soft(item?.testPlainFile).toBe(join(project.dir, cases));
    ctx.expect.soft(graph.testPlainFiles).toMatchObject([{ item: item?.id, acceptance: [{ id: "welcome", line: 8 }] }]);
  });

  test.concurrent("project checks report stray scenarios without treating them as modules", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("hello");
    const cases = "tests/stray.plain";
    writeFile(project, cases, scenarios("say-hello", "***acceptance tests***\n\n# welcome\nPrint hello."));
    const cli = await parseJson(e2e, project, ".", 1);
    for (const results of [cli, checkPlainTargets(project.dir)]) {
      ctx.expect.soft(results.filter((r) => r.ok).map((r) => r.moduleName)).toEqual(["hello"]);
      const problems = results
        .filter((r) => !r.ok)
        .flatMap((r) => r.problems ?? [])
        .join("\n");
      ctx.expect.soft(problems).toContain(cases);
      ctx.expect.soft(problems).toContain("tests/hello/");
    }
    const refused = await e2e.turri(project, ["parse", cases]);
    ctx.expect.soft(refused.code).toBe(1);
    ctx.expect.soft(refused.output).toContain("hello.plain");
  });

  test.concurrent("a circular base chain is refused without hiding a valid sibling module", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("hello");
    for (const [name, base] of [
      ["red", "blue"],
      ["blue", "red"],
    ]) {
      writeFile(project, `${name}.plain`, `---\nbase: ${base}\n---\n\n${greeting("Print the colour.")}`);
    }
    const before = snapshot(project.dir, []);
    const results = await parseJson(e2e, project, ".", 1);
    ctx.expect.soft(results).toContainEqual(ctx.expect.objectContaining({ moduleName: "hello", ok: true }));
    const errors = results.filter((r) => !r.ok);
    ctx.expect.soft(errors).toHaveLength(2);
    for (const error of errors) ctx.expect.soft(error.error).toMatch(/circular base|base.*cycle/i);
    ctx.expect.soft(changedFiles(before, snapshot(project.dir, []))).toEqual([]);
  });

  test.concurrent("outdated inheritance and import keys give actionable corrections instead of silently dropping dependencies", (ctx) => {
    const project = useE2E(ctx).project("chain");
    const file = join(project.dir, "app.plain");
    for (const [oldKey, current] of [
      ["requires:", "base:"],
      ["import:", "imports:"],
    ] as const) {
      editFile(project, "app.plain", (text) => text.replace(current, oldKey));
      const result = checkPlainFile(file);
      ctx.expect.soft(result).toMatchObject({ ok: false, errorType: "PlainSyntaxError" });
      ctx.expect.soft(result.error).toContain(oldKey);
      ctx.expect.soft(result.error).toContain(current);
      editFile(project, "app.plain", (text) => text.replace(oldKey, current));
      ctx.expect.soft(checkPlainFile(file).ok).toBe(true);
    }
  });

  test.concurrent("an editor preserves source text and distinguishes scenario headings from literal examples", (ctx) => {
    useE2E(ctx);
    const lines = ["---", "module: hello", "func_id: greet", "---", "***acceptance tests***", "# welcome", "See :Greeting: and `hello`."];
    const highlighted = highlightLines(lines);
    ctx.expect.soft(highlighted.map((line) => line.map((token) => token.text).join(""))).toEqual(lines);
    // The visible role matters, not the grammar's scope names or how it splits a span into tokens.
    const roles = highlighted.map((line) => line.flatMap((token) => Array(token.text.length).fill(roleOf(token.scopes))));
    for (const [line, text, role] of [
      [1, "hello", "module"],
      [2, "greet", "id"],
      [4, "acceptance", "section"],
      [5, "welcome", "id"],
      [6, "Greeting", "concept"],
      [6, "hello", "literal"],
    ] as const) {
      const offset = lines[line]!.indexOf(text);
      ctx.expect.soft(roles[line]?.slice(offset, offset + text.length), lines[line]).toEqual(Array(text.length).fill(role));
    }
  });

  test.concurrent("a host can trace an expanded diff to the template and module lines the author can edit", (ctx) => {
    useE2E(ctx);
    const definition = "- :Greeting: is a welcome.";
    const written = "Show [the greeting](welcome.txt).";
    const diff = ["--- a/hello.plain", "+++ b/hello.plain", "@@ -1,2 +1,2 @@", ` ${definition}`, "-Print hello.", "+Show `[resource]the greeting`."];
    const where = locateDiffLines(diff.join("\n"), [
      { name: "hello.plain", text: greeting(written) },
      { name: "template/terms.plain", text: `***definitions***\n\n${definition}\n` },
    ]);
    ctx.expect.soft(where[3]).toMatchObject({ file: "template/terms.plain", line: 3 });
    ctx.expect.soft(where[4]).toBeUndefined();
    ctx.expect.soft(where[5]).toMatchObject({ file: "hello.plain", line: 8, written });
  });
});
