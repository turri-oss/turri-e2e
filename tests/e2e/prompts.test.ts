import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isStack, stdlibTemplates } from "@turri-dev/core/plain";
import { readLedger } from "@turri-dev/core/project";
import { describe, test } from "vitest";
import { useE2E } from "./library.ts";
import { changedFiles, snapshot, writeFile } from "../../src/project.ts";
import { inHost } from "./host.ts";
import { localPulse } from "./local-pulse.ts";

function block(prompt: string, tag: string): string {
  const start = prompt.indexOf(`<${tag}>`);
  const end = prompt.indexOf(`</${tag}>`, start);
  if (start < 0 || end < 0) throw new Error(`Missing ${tag} block in the host prompt`);
  return prompt.slice(start, end);
}

describe("stable and isolated chat briefs", () => {
  test.concurrent("disabling every rule removes the wrapper and restoring defaults gives the identical ordered block", async (ctx) => {
    const project = useE2E(ctx).project("hello");
    const { first, names, disabled, restored } = await inHost(project, "ruleCycle", ctx.signal);
    const original = block(first, "plain-rules");
    const actual = [...original.matchAll(/^<rule name="([^"]+)">$/gm)].map((m) => m[1]);
    ctx.expect.soft(names).toContain("stdlib");
    ctx.expect.soft(actual).toEqual(names);
    ctx.expect.soft(disabled.includes("<plain-rules>")).toBe(false);
    ctx.expect.soft(disabled.includes("<rule name=")).toBe(false);
    ctx.expect.soft(disabled.includes("<turri>")).toBe(true);
    ctx.expect.soft(block(restored, "plain-rules") === original).toBe(true);
  });

  test.concurrent("the published stack catalogue reaches the authoring rule with its conformance partners", async (ctx) => {
    const project = useE2E(ctx).project("hello");
    const { first } = await inHost(project, "ruleCycle", ctx.signal);
    const catalogue = first.match(/<rule name="stdlib">([\s\S]*?)<\/rule>/)?.[1] ?? "";
    const stacks = stdlibTemplates().filter(isStack);
    ctx.expect(stacks.length).toBeGreaterThan(1);
    for (const stack of stacks) {
      ctx.expect.soft(catalogue.includes(stack.name), stack.name).toBe(true);
      if (stack.conformance) ctx.expect.soft(catalogue.includes(stack.conformance), stack.conformance).toBe(true);
    }
  });

  test.concurrent("concurrent prompt preparation respects hidden chat identity and a blank host surface", async (ctx) => {
    const p = useE2E(ctx).project("hello");
    mkdirSync(join(p.root, "home"));
    const { first, second, a, b } = await inHost(p, "brief", ctx.signal);
    ctx.expect(a).not.toBe(b);
    ctx.expect.soft(first.endsWith(`Seen by ${a}`)).toBe(true);
    ctx.expect.soft(second.endsWith(`Seen by ${b}`)).toBe(true);
    ctx.expect.soft(block(first, "turri")).not.toContain("<surface>");
    ctx.expect.soft(block(first, "plain-rules") === block(second, "plain-rules")).toBe(true);
  });

  test.concurrent("external guidance and review changes refresh the next turn without templating the author's braces", async (ctx) => {
    const p = useE2E(ctx).project("hello", { review: false });
    mkdirSync(join(p.root, "home"));
    writeFileSync(join(p.root, "home", "AGENTS.md"), "\uFEFFEarlier guidance.\r\n");
    const { first, updated } = await inHost(p, "brief", ctx.signal);
    ctx.expect.soft(first.includes("Earlier guidance.")).toBe(true);
    ctx.expect.soft(first.includes("\uFEFFEarlier guidance.")).toBe(false);
    ctx.expect.soft(updated.includes("Earlier guidance.")).toBe(false);
    ctx.expect.soft(updated.split("Updated & {{literal}} guidance")).toHaveLength(2);
    ctx.expect.soft(block(first, "project config")).toContain("review: false");
    ctx.expect.soft(block(updated, "project config")).toContain("review: true");
  });

  test.concurrent("the chat includes neighbouring projects but excludes dependency, build and hidden folders", async (ctx) => {
    const p = useE2E(ctx).project("hello");
    mkdirSync(join(p.root, "home"));
    for (const name of ["plain_modules", "node_modules", ".cache"]) writeFile(p, `${name}/config.turri.yaml`, "module: excluded.plain\n");
    writeFile(p, "neighbour/config.turri.yaml", "module: visible.plain\n");
    writeFile(p, "config.turri.hello.yaml", "review: true\n");
    const config = block((await inHost(p, "brief", ctx.signal)).first, "project config");
    ctx.expect.soft(config).toMatch(/neighbour\/config.turri.yaml[\s\S]*visible\.plain/);
    ctx.expect.soft(config).toMatch(/config\.turri\.hello\.yaml[\s\S]*review: true/);
    ctx.expect.soft(config).not.toContain("excluded.plain");
  });

  test.concurrent("in-place and capture-only projects receive distinct testing and destination instructions", async (ctx) => {
    const p = useE2E(ctx).project("hello", { "capture-from": "../original", "testing-scripts-run-on": "copy" });
    writeFile(p, "second/config.turri.yaml", "build-into: ..\ncapture-from: ..\ntesting-scripts-run-on: in-place\n");
    mkdirSync(join(p.root, "home"));
    const config = block((await inHost(p, "brief", ctx.signal)).first, "project config");
    const [captured, built] = config.split("second/config.turri.yaml");
    ctx.expect.soft(captured).toMatch(/- capture-from: \.\.\/original[\s\S]*- testing-scripts-run-on: copy/);
    ctx.expect.soft(built).toMatch(/- build-into: \.\.[\s\S]*- testing-scripts-run-on: in-place/);
    ctx.expect.soft(built).not.toContain("- capture-from:");
  });
});

describe("a coding agent's inputs", () => {
  test.concurrent("a linked declaration preserves its JSDoc and literal template examples in the coding preview", async (ctx) => {
    const e2e = useE2E(ctx);
    const p = e2e.project("hello");
    const original = "/** Example: `{{ customer }}` with <markup>. */\nexport declare function greet(name: string): string;";
    writeFile(p, "contract.d.ts", original);
    writeFile(p, "hello.plain", "***implementation reqs***\n\n- Use [the interface](contract.d.ts).\n\n***functional specs***\n\n# greet\nSay hello.\n");
    const run = await e2e.turri(p, ["regenerate", "hello.plain", "--pulse-per-module", "--dry-run"], { env: { TURRI_HOME: join(p.root, "home") } });
    ctx.expect(run.code, run.output.slice(-500)).toBe(0);
    ctx.expect.soft(run.output.replaceAll("\r\n", "\n").includes(original)).toBe(true);
  });

  test.concurrent("a named module script takes priority over discoverable scripts in the published preview", async (ctx) => {
    const e2e = useE2E(ctx);
    const p = e2e.project("hello");
    writeFile(p, "hello.plain", "***implementation reqs***\n\n- Python.\n\n***functional specs***\n\n# greet\nSay hello.\n");
    writeFile(p, "run_unittests_fallback.sh", "#!/bin/bash\n# incorrect-fallback\nexit 1\n");
    writeFile(p, "check selected.sh", "#!/bin/bash\n# selected-command\nexit 0\n");
    writeFile(p, "config.turri.hello.yaml", "unittests-script: check selected.sh\n");
    const run = await e2e.turri(p, ["regenerate", "hello.plain", "--pulse-per-module", "--dry-run"], { env: { TURRI_HOME: join(p.root, "home") } });
    ctx.expect(run.code, run.output.slice(-500)).toBe(0);
    ctx.expect.soft(run.output.includes("selected-command")).toBe(true);
    ctx.expect.soft(run.output.includes("incorrect-fallback")).toBe(false);
  });

  test.concurrent("a missing project toolchain is called out before the chat suggests a stack", async (ctx) => {
    const p = useE2E(ctx).project("hello");
    writeFile(p, "hello.plain", "***implementation reqs***\n\n- Node.js 999.\n\n***functional specs***\n\n# greet\nSay hello.\n");
    const { first } = await inHost(p, "brief", ctx.signal);
    ctx.expect.soft(block(first, "this machine")).toMatch(/hello:.*Node 999.*(?:OLDER|LACKS)/);
  });
  test.concurrent("a long linked document is shortened with a whole-file reference while short neighbours remain intact", async (ctx) => {
    const e2e = useE2E(ctx);
    const p = e2e.project("hello");
    const guide = "OPEN-LONG\n" + "a long example line.\n".repeat(1200) + "CLOSE-LONG";
    writeFile(
      p,
      "hello.plain",
      "***implementation reqs***\n\n- Use [manual](guide.md) and [notes](short.md).\n\n***functional specs***\n\n# greet\nSay hello.\n",
    );
    writeFile(p, "guide.md", guide);
    writeFile(p, "short.md", "literal $& and {{#if user}} preserved {{/if}}");
    const run = await e2e.turri(p, ["regenerate", "hello.plain", "--pulse-per-module", "--dry-run"], { env: { TURRI_HOME: join(p.root, "home") } });
    ctx.expect(run.code, run.output.slice(-500)).toBe(0);
    ctx.expect.soft(run.output.includes("OPEN-LONG")).toBe(true);
    ctx.expect.soft(run.output.includes("CLOSE-LONG")).toBe(false);
    ctx.expect.soft(run.output.includes(`${guide.length} characters whole`)).toBe(true);
    ctx.expect.soft(/whole="[^"]*guide\.md"/.test(run.output)).toBe(true);
    ctx.expect.soft(run.output.includes("literal $& and {{#if user}} preserved {{/if}}")).toBe(true);
  });

  test.concurrent("the actual coding request carries its task and testing script without chat rules or template notes", async (ctx) => {
    const { requests } = await localPulse(useE2E(ctx));
    const first = JSON.parse(requests[0]!) as { messages: Array<{ role: string; content: unknown }> };
    const task = first.messages
      .filter((m) => ["system", "developer"].includes(m.role))
      .map((m) => JSON.stringify(m.content))
      .join("\n");
    for (const required of ["Write hello to hello.txt.", "hello:greet", "grep -qx hello", "check.sh"])
      ctx.expect.soft(task.includes(required), required).toBe(true);
    for (const forbidden of ["<plain-rules>", "{{!--", "{{> regenerate/", "{{#if ", "{{/if}}"])
      ctx.expect.soft(task.includes(forbidden), forbidden).toBe(false);
  });
});

describe("what a host gives the chat", () => {
  test.concurrent("the host keeps its preamble, literal surface and final word on the right chat", async (ctx) => {
    const project = useE2E(ctx).project("hello");
    mkdirSync(join(project.root, "home"));
    writeFileSync(join(project.root, "home", "AGENTS.md"), "Describe progress in nautical miles.");
    const { first, id } = await inHost(project, "prompts", ctx.signal);
    ctx.expect.soft(first.startsWith("Host preamble")).toBe(true);
    ctx.expect.soft(first.split("Describe progress in nautical miles.")).toHaveLength(2);
    ctx.expect.soft(block(first, "surface")).toContain("Studio {{workspace}} & <panels>");
    ctx.expect.soft(first.endsWith(`Studio chat ${id}`)).toBe(true);
    ctx.expect.soft(block(first, "toolchains on this machine")).toMatch(/TypeScript \(node, npm\)/);
  });

  test.concurrent("rule exclusions and the standard library catalogue refresh in an open chat", async (ctx) => {
    const project = useE2E(ctx).project("hello");
    writeFile(project, "config.turri.yaml", "module: hello.plain\nsentinel: false\nrules-off: [definitions.md, concise-specs]\n");
    const { first, changed, restored } = await inHost(project, "prompts", ctx.signal);
    const names = (text: string) => [...text.matchAll(/^<rule name="([^"]+)">$/gm)].map((m) => m[1]!);
    for (const name of ["definitions", "concise-memento"]) {
      ctx.expect.soft(names(first)).not.toContain(name);
      ctx.expect.soft(names(restored)).toContain(name);
    }
    ctx.expect.soft(names(changed)).toEqual(names(first).filter((name) => name !== "stdlib"));
    ctx.expect.soft(names(restored)).toEqual([...new Set(names(restored))]);
    const catalogue = block(first, "plain-rules");
    ctx.expect.soft(catalogue.includes("stdlib/cli/python-argparse")).toBe(true);
    ctx.expect.soft(catalogue.includes("stdlib/cli/conformance/python-argparse")).toBe(true);
    ctx.expect.soft(changed.includes("stdlib/cli/conformance/python-argparse")).toBe(false);
    ctx.expect.soft(restored.includes("stdlib/cli/conformance/python-argparse")).toBe(true);
  });

  test.concurrent("turning on conformance changes the next brief without stale instructions", async (ctx) => {
    const project = useE2E(ctx).project("hello", { "conformance-tests": false });
    const { first, changed } = await inHost(project, "prompts", ctx.signal);
    ctx.expect.soft(block(first, "project config")).toContain("hello.plain");
    ctx.expect.soft(block(first, "conformance-tests")).toMatch(/conformance-tests: false[\s\S]*\/conform/);
    ctx.expect.soft(block(changed, "conformance-tests")).toContain("conformance-tests: true");
    ctx.expect.soft(block(changed, "conformance-tests")).not.toContain("conformance-tests: false");
    for (const text of [first, changed]) ctx.expect.soft(text).not.toMatch(/{{[#/](if|each)\b|{{>\s*chat\//);
  });
});

describe("the coding prompt a person can preview", () => {
  test.concurrent("a module preview carries its own requirements, resources and test command but no authoring rules", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("hello");
    writeFile(
      project,
      "hello.plain",
      "***definitions***\n\n- :Tool: follows [the guide](guide.md).\n\n***implementation reqs***\n\n- Write in Python.\n\n***functional specs***\n\n# greet\nPrint the greeting from :Tool:.\n",
    );
    writeFile(project, "guide.md", "The greeting is {{message}} & <welcome>.");
    writeFile(project, "test_scripts/run_unittests_python.sh", "#!/bin/bash\n# check-hello-only\nexit 0\n");
    writeFile(project, "AGENTS.md", "chat-only guidance X734");
    const before = snapshot(project.dir, [".turri", "plain_modules/.turri"]);
    const result = await e2e.turri(project, ["regenerate", "hello.plain", "--pulse-per-module", "--dry-run"], {
      env: { TURRI_HOME: join(project.root, "home") },
    });
    ctx.expect(result.code, result.output.slice(-500)).toBe(0);
    for (const text of ["Write in Python.", "Print the greeting from :Tool:.", "hello:greet", "The greeting is {{message}} & <welcome>.", "check-hello-only"]) {
      ctx.expect.soft(result.output.includes(text), text).toBe(true);
    }
    ctx.expect.soft(result.output).not.toMatch(/<plain-rules>|chat-only guidance X734/);
    ctx.expect.soft(readLedger(project.dir, { kinds: ["model.call", "job.started"] })).toEqual([]);
    ctx.expect.soft(changedFiles(before, snapshot(project.dir, [".turri", "plain_modules/.turri"]))).toEqual([]);
  });
});
