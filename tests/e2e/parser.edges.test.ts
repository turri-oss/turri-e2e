import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  checkPlainFile,
  conceptBeingTyped,
  conceptsOf,
  findConcepts,
  highlightLines,
  isStack,
  iterateFunctionalSpecs,
  locateDiffLines,
  plainFileParser,
  plainGraph,
  resolveTemplateDirs,
  roleOf,
  stdlibTemplates,
} from "@turri-dev/core/plain";
import { describe, test, type TestContext } from "vitest";
import { useE2E } from "./library.ts";
import { editFile, writeFile } from "../../src/project.ts";

const moduleText = (body: string) => `***implementation reqs***\n\n- Python.\n\n***functional specs***\n\n# greet\n${body}\n`;
const scenario = (body: string, module = "hello") => `---\nmodule: ${module}\nfunc_id: greet\n---\n\n${body}\n`;

function editor(ctx: TestContext, source = moduleText("Say hello.")) {
  const project = useE2E(ctx).project("hello");
  const write = (name: string, text: string) => writeFile(project, name, text);
  const file = join(project.dir, "hello.plain");
  const check = () => checkPlainFile(file);
  const tree = (strict = false) =>
    plainFileParser("hello.plain", resolveTemplateDirs(file), { testDir: join(project.dir, "tests"), requireTestPlainFiles: strict })[1];
  const selected = (expand = true) => [...iterateFunctionalSpecs(tree(), expand)][0]!;
  write("hello.plain", source);
  return { project, write, file, check, tree, selected };
}

describe("editor regressions", () => {
  test.concurrent("completion includes the opening colon but never reuses a closing colon", (ctx) => {
    useE2E(ctx);
    ctx.expect.soft(conceptBeingTyped("Then :")).toEqual({ typed: ":", start: 5 });
    ctx.expect.soft(conceptBeingTyped("Then :Us")).toEqual({ typed: ":Us", start: 5 });
    for (const finished of ["Then :User:", "Then :User: and", "no colon", "Then :two words"]) ctx.expect.soft(conceptBeingTyped(finished)).toBeUndefined();
    ctx.expect.soft(conceptBeingTyped(":User: :a.1_+-")).toEqual({ typed: ":a.1_+-", start: 7 });
  });

  test.concurrent("concept offsets select the right source after an emoji and accented text", (ctx) => {
    useE2E(ctx);
    const text = "🥭 café :A.b-2_+: and :A.b-2_+:, not :two words:.";
    const hits = findConcepts(text);
    ctx.expect.soft(hits.map((hit) => hit.start)).toEqual([text.indexOf(":"), text.indexOf(":", text.indexOf("and"))]);
    ctx.expect.soft(hits.map((hit) => text.slice(hit.start, hit.end))).toEqual([":A.b-2_+:", ":A.b-2_+:"]);
  });

  test.concurrent("the graph and completion list expose body-only definitions while the memento keeps Markdown", (ctx) => {
    const definition = "- :Buyer:, :Client: **pays** a :User:.";
    const x = editor(ctx, `***definitions***\n\n- :User: is a person.\n\n${definition}\n\n${moduleText("Greet :Buyer:.")}`);
    const visible = conceptsOf(x.file);
    const graph = plainGraph(x.project.dir);
    for (const concept of [":Buyer:", ":Client:"]) {
      ctx.expect.soft(visible).toContainEqual({ concept, definition: "**pays** a :User:.", module: "hello" });
      ctx.expect.soft(graph.concepts.find((c) => c.concept === concept)).toMatchObject({ text: "**pays** a :User:.", module: "hello" });
    }
    ctx.expect.soft(x.selected().mementoSections.definitions).toContain(definition);
  });

  test.concurrent("inspection recovers imported and local concepts then explicit exports before dependencies", (ctx) => {
    const x = editor(
      ctx,
      `---\nimports: [absent, shared]\nbase: [base, missing]\n---\n\n***definitions***\n\n- :Thing: exists.\n\n${moduleText("Show :Thing:.")}`,
    );
    x.write("template/shared.plain", "***definitions***\n\n- :Money: is an amount.\n");
    x.write(
      "base.plain",
      `---\nexported_concepts: [':Order:']\n---\n\n***definitions***\n\n- :User: signs up.\n- :Order: belongs to :User:.\n- :Hidden: is private.\n\n${moduleText("Accept orders.")}`,
    );
    ctx.expect.soft(x.check().ok).toBe(false);
    ctx.expect
      .soft(
        conceptsOf(x.file)
          .filter((c) => c.module)
          .map((c) => [c.concept, c.module]),
      )
      .toEqual([
        [":Money:", "shared"],
        [":Thing:", "hello"],
        [":Order:", "base"],
        [":User:", "base"],
      ]);
  });

  test.concurrent("a missing ordinary base names exactly the unresolved module", (ctx) => {
    const x = editor(ctx, `---\nbase: missing\n---\n${moduleText("Say hello.")}`);
    ctx.expect.soft(x.check()).toMatchObject({ ok: false, errorType: "ModuleDoesNotExistError", error: "Module does not exist (missing)." });
    x.write("missing.plain", moduleText("Say goodbye."));
    ctx.expect.soft(x.check().ok).toBe(true);
  });

  test.concurrent("an unknown section preserves spelling and the full ordered list of allowed headings", (ctx) => {
    const x = editor(ctx, "***definitions***\r\n\r\n***NoPe:***\r\n");
    const bad = x.check();
    ctx.expect
      .soft(bad)
      .toMatchObject({
        ok: false,
        errorType: "PlainSyntaxError",
        error:
          "Plain syntax error: Syntax error at line 3 in module 'hello': Invalid section heading (`NoPe:`). Allowed headings: definitions, implementation reqs, test reqs, functional specs",
      });
    ctx.expect.soft(bad.nextStep).toBeUndefined();
  });

  test.concurrent("an obsolete functional bullet quotes the body without its marker and offers migration", (ctx) => {
    const bad = editor(ctx, moduleText("A task can be added.").replace("# greet\n", "- ")).check();
    ctx.expect
      .soft(bad.error)
      .toBe(
        "Plain syntax error: Syntax error at line 7 in module 'hello': Content before the first `# <func-id>` heading in the functional specs section (`A task can be added.`). A functionality is a `# <func-id>` heading followed by its body; the previous syntax is not supported.",
      );
    ctx.expect.soft(bad.nextStep).toMatch(/hello\.plain.*convert/i);
  });

  test.concurrent("diff locations keep complete section markers and consume repeated lines once", (ctx) => {
    useE2E(ctx);
    const files = [
      { name: "app.plain", text: "***definitions***\n- :User: is a person.\n***functional specs***\n# show\nSame\nSame\n" },
      { name: "template/a.plain", text: "***implementation reqs***\n- Python.\n" },
    ];
    const where = locateDiffLines("+- :User: is a person.\n+- Python.\n+Same\n+Same\n+Same", files);
    ctx.expect.soft(where[0]).toMatchObject({ file: "app.plain", line: 2, section: "***definitions***" });
    ctx.expect.soft(where[1]).toMatchObject({ file: "template/a.plain", line: 2, section: "***implementation reqs***" });
    ctx.expect.soft([where[2], where[3]]).toMatchObject([
      { line: 5, section: "***functional specs***" },
      { line: 6, section: "***functional specs***" },
    ]);
    ctx.expect.soft(where[4]).toBeUndefined();
  });

  test.concurrent("a test-file diff header disambiguates identical scenario text in different files", (ctx) => {
    useE2E(ctx);
    const files = ["a", "b"].map((name) => ({ name: `tests/hello/${name}.plain`, text: scenario(`***acceptance tests***\n\n# ${name}\nExpect hello.`) }));
    const where = locateDiffLines("+++ b/tests/hello/b.plain\n+Expect hello.\n+++ b/tests/hello/a.plain\n+Expect hello.", files);
    ctx.expect.soft(where[1]).toMatchObject({ file: files[1]!.name, line: 9 });
    ctx.expect.soft(where[3]).toMatchObject({ file: files[0]!.name, line: 9 });
  });

  test.concurrent("comments and inline literals hide concepts without changing the next real heading", (ctx) => {
    useE2E(ctx);
    const lines = ["***functional specs***", "# first", "> # fake :Example:", "`:Example:`", "# second", ":Example:"];
    const tokens = highlightLines(lines);
    ctx.expect.soft(tokens.map((row) => row.map((t) => t.text).join(""))).toEqual(lines);
    const roles = (line: number) => tokens[line]!.map((t) => roleOf(t.scopes));
    ctx.expect.soft(roles(2)).toContain("comment");
    ctx.expect.soft(roles(3)).toContain("literal");
    for (const line of [2, 3]) ctx.expect.soft(roles(line)).not.toContain("concept");
    ctx.expect.soft(roles(4)).toContain("id");
    ctx.expect.soft(roles(5)).toContain("concept");
  });
});

describe("repeated reads and repairs", () => {
  test.concurrent("a nested resource appearing and disappearing invalidates both cached failure and success", (ctx) => {
    const target = "resources/provider/openapi.yaml";
    const x = editor(ctx, `***definitions***\n\n- :Api: is [the contract](${target}).\n\n${moduleText("Call :Api:.")}`);
    x.write("resources/provider/other.yaml", "unrelated");
    x.write("tests/hello/check.plain", scenario("***acceptance tests***\n\n# good\nExpect success."));
    ctx.expect.soft(x.check().error).toContain(`Link ${target} does not exist`);
    x.write(target, "openapi: 3.1.0\n");
    ctx.expect.soft(x.check().ok).toBe(true);
    rmSync(join(x.project.dir, target));
    ctx.expect.soft(x.check().error).toContain(target);
  });

  test.concurrent("a directory in the first resource folder blocks a valid fallback until removed", (ctx) => {
    const x = editor(ctx, moduleText("Follow [guide](guide.md)."));
    x.write("template/guide.md", "fallback");
    const first = join(x.project.dir, "guide.md");
    mkdirSync(first);
    ctx.expect.soft(x.check().error).toMatch(/guide\.md.*must be a file/);
    rmSync(first, { recursive: true });
    ctx.expect.soft(x.check()).toMatchObject({ ok: true });
    x.write("guide.md", "local");
    ctx.expect.soft(plainGraph(x.project.dir).items.find((i) => i.funcId === "greet")?.resources[0]?.file).toBe(first);
  });

  test.concurrent("a caller cannot poison another parse by mutating a returned tree", (ctx) => {
    const x = editor(ctx);
    const tree = x.tree();
    const before = structuredClone(tree);
    const list = tree["functional specs"] as Array<{ markdown: string }>;
    list[0]!.markdown = "poisoned";
    list.length = 0;
    ctx.expect.soft(x.tree()).toEqual(before);
    ctx.expect.soft(x.selected().mementoSections["functional specs"]).toEqual(["Say hello."]);
  });

  test.concurrent("same-length edits to a nested template invalidate an otherwise unchanged module", (ctx) => {
    const x = editor(ctx, moduleText('{% include "outer.txt", name: "sea" %}'));
    x.write("template/outer.txt", 'At {{ name }}: {% include "inner.txt", city: "Oslo" %}');
    x.write("template/inner.txt", "East {{ city | code_variable }}");
    ctx.expect.soft(x.selected(false)).toMatchObject({ codeVariables: { city: "Oslo" }, mementoSections: { "functional specs": ["At sea: East {{ city }}"] } });
    x.write("template/inner.txt", "West {{ city | code_variable }}");
    ctx.expect.soft(x.selected().mementoSections["functional specs"]).toEqual(["At sea: West Oslo"]);
  });

  test.concurrent("a missing include is ignored in a comment but required when uncommented", (ctx) => {
    const x = editor(ctx, moduleText('Show help.\n\n> {% include "absent.txt" %}'));
    ctx.expect.soft(x.check().ok).toBe(true);
    editFile(x.project, "hello.plain", (text) => text.replace("> {%", "{%"));
    ctx.expect.soft(x.check().error).toContain("absent.txt");
    x.write("template/absent.txt", "Recovered.");
    ctx.expect.soft(x.selected().mementoSections["functional specs"][0]).toContain("Recovered.");
  });

  test.concurrent("a scenario-only edit, deletion and recreation are visible without touching its module", (ctx) => {
    const x = editor(ctx);
    const name = "tests/hello/case.plain";
    for (const id of ["one", "two", null, "two"]) {
      if (id) x.write(name, scenario(`***conformance tests***\n\n# ${id}\nExpected ${id}.`));
      else rmSync(join(x.project.dir, name));
      ctx.expect.soft(x.selected().mementoSections.conformance_tests).toEqual(id ? [{ id, text: `Expected ${id}.` }] : []);
    }
  });

  test.concurrent("strict scenario completeness cannot contaminate optional parsing or its cache", (ctx) => {
    const x = editor(ctx);
    ctx.expect.soft(() => x.tree(true)).toThrow(/greet/);
    ctx.expect.soft(x.check().ok).toBe(true);
    x.write("tests/hello/case.plain", scenario("***acceptance tests***\n\n# one\nGreet."));
    ctx.expect.soft(() => x.tree(true)).not.toThrow();
  });

  test.concurrent("the base64 limit applies at 8192 characters and recovery needs no restart", (ctx) => {
    const x = editor(ctx, moduleText("A".repeat(8191)));
    ctx.expect.soft(x.check().ok).toBe(true);
    x.write("hello.plain", moduleText("A".repeat(8192)));
    ctx.expect.soft(x.check().error).toMatch(/base64.*8192|8192.*base64/i);
    x.write("hello.plain", moduleText("A".repeat(4096) + " " + "A".repeat(4096)));
    ctx.expect.soft(x.check().ok).toBe(true);
  });
});

describe("module and scenario boundaries", () => {
  test.concurrent("line endings do not change mixed Markdown, nested list indentation or scenario text", (ctx) => {
    const body = "Show **bold** and _italic_.\n\n- outer\n  - nested\n\n```txt\n# literal\n```";
    const x = editor(ctx);
    for (const newline of ["\n", "\r\n"]) {
      x.write("hello.plain", moduleText(body).replaceAll("\n", newline));
      x.write("tests/hello/lines.plain", scenario("***acceptance tests***\n\n# one\nKeep `hello`.\n\nThen finish.").replaceAll("\n", newline));
      const sections = x.selected().mementoSections;
      ctx.expect.soft(sections["functional specs"]).toEqual([body]);
      ctx.expect.soft(sections.acceptance_tests).toEqual([{ id: "one", text: "Keep `hello`.\n\nThen finish." }]);
    }
  });

  test.concurrent("scenario discovery visits sorted files before sorted subdirectories independent of creation order", (ctx) => {
    const x = editor(ctx);
    for (const [file, id] of [
      ["z/one", "last"],
      ["z", "second"],
      ["a/one", "third"],
      ["a", "first"],
    ] as const) {
      x.write(`tests/hello/${file}.plain`, scenario(`***acceptance tests***\n\n# ${id}\nExample.`));
    }
    ctx.expect.soft(x.selected().mementoSections.acceptance_tests.map((s) => s.id)).toEqual(["first", "second", "third", "last"]);
  });

  test.concurrent("repeating a direct ancestor does not duplicate its inherited behaviours", (ctx) => {
    const x = editor(ctx, `---\nbase: [bottom, middle]\n---\n${moduleText("Top.")}`);
    x.write("bottom.plain", moduleText("Bottom."));
    x.write("middle.plain", `---\nbase: bottom\n---\n${moduleText("Middle.")}`);
    ctx.expect.soft(x.tree()["base functional specs"]).toMatchObject([
      { module: "bottom", id: "greet" },
      { module: "middle", id: "greet" },
    ]);
  });

  test.concurrent("scenario links identify the failing file and scenario and recover with a supplied resource", (ctx) => {
    const x = editor(ctx);
    x.write("tests/hello/expected.plain", scenario("***acceptance tests***\n\n# compare\nMatch [the example](sample.txt)."));
    const missing = x.check();
    for (const name of ["expected.plain", "compare", "sample.txt"]) ctx.expect.soft(missing.error).toContain(name);
    x.write("sample.txt", "hello");
    ctx.expect.soft(x.check().functionalSpecs).toMatchObject([{ acceptance: 1 }]);
  });

  test.concurrent("a definition depending on a sub-bullet reference follows that dependency and its independent peers", (ctx) => {
    const x = editor(
      ctx,
      `***definitions***\n\n- :Parent: has:\n  - a :Child:.\n- :Child: is a name.\n- :Peer: is independent.\n\n${moduleText("Show :Parent:.")}`,
    );
    ctx.expect.soft(x.selected().mementoSections.definitions).toEqual(["- :Child: is a name.", "- :Peer: is independent.", "- :Parent: has:\n  - a :Child:."]);
  });

  test.concurrent("a deep chain keeps same-named behaviours and scenarios attached to the correct ancestor", (ctx) => {
    const x = editor(ctx);
    const chain = ["first", "second", "third", "fourth", "fifth", "hello"];
    for (const [n, name] of chain.entries()) {
      x.write(`${name}.plain`, (n ? `---\nbase: ${chain[n - 1]}\n---\n` : "") + moduleText(`Say ${name}.`));
      x.write(`tests/${name}/a.plain`, scenario(`***acceptance tests***\n\n# ok\nExpect ${name}.`, name));
    }
    const tree = x.tree(true);
    ctx.expect
      .soft(tree["base functional specs"])
      .toMatchObject(chain.slice(0, -1).map((module) => ({ module, id: "greet", acceptance_tests: [{ id: "ok", text: `Expect ${module}.` }] })));
    ctx.expect.soft(x.selected().mementoSections.acceptance_tests).toEqual([{ id: "ok", text: "Expect hello." }]);
  });

  test.concurrent("a diamond import contributes its shared requirements once in dependency order", (ctx) => {
    const x = editor(ctx, `---\nimports: [left, right]\n---\n${moduleText("Do it.")}`);
    for (const name of ["shared", "left", "right"])
      x.write(`template/${name}.plain`, (name === "shared" ? "" : "---\nimports: shared\n---\n") + `***implementation reqs***\n\n- Use ${name}.\n`);
    ctx.expect.soft(x.selected().mementoSections["implementation reqs"]).toEqual(["- Use shared.", "- Use left.", "- Use right.", "- Python."]);
  });

  test.concurrent("an indirect import cycle fails and removing one edge restores the module", (ctx) => {
    const x = editor(ctx, `---\nimports: left\n---\n${moduleText("Do it.")}`);
    x.write("template/left.plain", "---\nimports: right\n---\n***implementation reqs***\n\n- Left.\n");
    x.write("template/right.plain", "---\nimports: left\n---\n***implementation reqs***\n\n- Right.\n");
    ctx.expect.soft(x.check().error).toMatch(/circular|cycle/i);
    x.write("template/right.plain", "***implementation reqs***\n\n- Right.\n");
    ctx.expect.soft(x.check().ok).toBe(true);
  });

  test.concurrent("cycle diagnostics distinguish ten cycles from overflow and keep a deterministic first ten", (ctx) => {
    const x = editor(ctx);
    for (const n of [10, 11]) {
      const pairs = Array.from({ length: n }, (_, i) => `- :A${i}: uses :B${i}:.\n- :B${i}: uses :A${i}:.`).join("\n\n");
      x.write("hello.plain", `***definitions***\n\n${pairs}\n\n${moduleText("Hi.")}`);
      const error = x.check().error ?? "";
      ctx.expect.soft(error).toContain(n === 10 ? "Found 10 cycle" : "more than 10 cycles");
      ctx.expect.soft(error.match(/^Cycle .+$/gm)).toEqual(Array.from({ length: 10 }, (_, i) => `Cycle ${i + 1}: :A${i}: -> :B${i}: -> :A${i}:`));
    }
  });

  test.concurrent("an acceptance scenario cannot reuse a conformance id in the same file", (ctx) => {
    const x = editor(ctx);
    x.write("tests/hello/a.plain", scenario("***conformance tests***\n\n# duplicate\nTest.\n\n***acceptance tests***\n\n# duplicate\nTry."));
    const error = x.check().error;
    ctx.expect.soft(error).toContain("duplicate");
    for (const line of [8, 13]) ctx.expect.soft(error).toMatch(new RegExp(`line ${line}\\b`));
  });

  test.concurrent("an unclosed scenario fence reports its file and closes only on a matching delimiter", (ctx) => {
    const x = editor(ctx);
    x.write("tests/hello/fence.plain", scenario("***acceptance tests***\n\n# code\n````md\n# example\n```"));
    ctx.expect.soft(x.check().error).toContain("fence.plain");
    editFile(x.project, "tests/hello/fence.plain", (s) => s + "````\n");
    ctx.expect.soft(x.selected().mementoSections.acceptance_tests).toMatchObject([{ id: "code", text: ctx.expect.stringContaining("# example") }]);
  });

  test.concurrent("invalid list directives never silently discard entries and a repaired scalar works", (ctx) => {
    const x = editor(ctx);
    x.write("template/help.plain", "***implementation reqs***\n\n- Use help.\n");
    for (const bad of ["[help, ' ']", "[help, 4]", "{one: help}", "[help,"]) {
      x.write("hello.plain", `---\nimports: ${bad}\n---\n${moduleText("Hi.")}`);
      ctx.expect.soft(x.check(), bad).toMatchObject({ ok: false, errorType: "PlainSyntaxError" });
    }
    x.write("hello.plain", `---\nimports: help\n---\n${moduleText("Hi.")}`);
    ctx.expect.soft(x.selected().mementoSections["implementation reqs"]).toContain("- Use help.");
  });

  test.concurrent("template failures report invalid filters and unresolved names before recovery", (ctx) => {
    const x = editor(ctx, moduleText('{% include "msg.txt", word: "a<b" %}'));
    for (const [text, pattern] of [
      ['{{ word | prohibited_chars: "<>" }}', /prohibited|</i],
      ["{{ missing_word }}", /missing_word/],
    ] as const) {
      x.write("template/msg.txt", text);
      ctx.expect.soft(x.check().error, text).toMatch(pattern);
    }
    x.write("template/msg.txt", "{{ word }}");
    ctx.expect.soft(x.check().ok).toBe(true);
  });

  test.concurrent("code_variable ignores explicit names and keeps the filtered value under the first include argument", (ctx) => {
    const x = editor(ctx, moduleText('{% include "msg.txt", word: "hello", city: "Oslo" %}'));
    for (const suffix of ["", ': "alias"', ': "123bad"']) {
      x.write("template/msg.txt", `{{ city | code_variable${suffix} }}`);
      ctx.expect(x.check().ok, suffix).toBe(true);
      ctx.expect(x.selected(false).codeVariables).toEqual({ word: "Oslo" });
      ctx.expect(x.selected(false).mementoSections["functional specs"]).toEqual(["{{ word }}"]);
      ctx.expect(x.selected().mementoSections["functional specs"]).toEqual(["Oslo"]);
    }
  });

  test.concurrent("a custom standard library refreshes reciprocal stack links without classifying shared templates as stacks", (ctx) => {
    const x = editor(ctx);
    const folder = join(x.project.dir, "stacks");
    mkdirSync(folder);
    ctx.expect.soft(stdlibTemplates(folder)).toEqual([]);
    for (const path of ["lang/test", "cli/common", "cli/echo", "cli/conformance/echo"])
      x.write(`stacks/${path}.plain`, "---\ndescription: Echo fixture\n---\n");
    const templates = stdlibTemplates(folder);
    ctx.expect.soft(templates.filter(isStack).map((t) => t.name)).toEqual(["stdlib/cli/echo"]);
    ctx.expect.soft(templates.find((t) => t.name === "stdlib/cli/echo")?.conformance).toBe("stdlib/cli/conformance/echo");
    ctx.expect.soft(templates.find((t) => t.name === "stdlib/cli/conformance/echo")?.tests).toBe("stdlib/cli/echo");
    rmSync(join(folder, "cli", "conformance", "echo.plain"));
    ctx.expect.soft(stdlibTemplates(folder).find((t) => t.name === "stdlib/cli/echo")?.conformance).toBeUndefined();
  });
});
