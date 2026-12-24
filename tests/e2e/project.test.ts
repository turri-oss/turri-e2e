import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isTurriError } from "@turri-dev/core";
import { plainGraph } from "@turri-dev/core/plain";
import {
  checkModule,
  configFilesOf,
  configForPlainFile,
  openProject,
  projectDirOf,
  projectFiles,
  projectPlaceFor,
  readProjectConfig,
  readSetting,
  testDirOf,
  turriDirOf,
} from "@turri-dev/core/project";
import { describe, test } from "vitest";
import { useE2E } from "./library.ts";
import { changedFiles, editFile, setConfig, snapshot, writeFile } from "../../src/project.ts";
import { inHost } from "./host.ts";

describe("where a host opens a project", () => {
  test.concurrent("discovery is read-only and opening a codebase twice keeps the first project", async (ctx) => {
    const project = useE2E(ctx).project("hello");
    const code = join(project.root, "my app");
    mkdirSync(join(code, "src"), { recursive: true });
    writeFileSync(join(code, "src", "app.ts"), "export const price = 42;\n");
    const folder = join(code, "plain");
    const before = snapshot(code, []);
    ctx.expect.soft(projectPlaceFor(code)).toMatchObject({ dir: folder, found: "set-up", codebase: code });
    ctx.expect.soft(changedFiles(before, snapshot(code, []))).toEqual([]);
    const opened = await openProject(code, { pulseMode: "module", captureConformance: false });
    ctx.expect.soft(opened).toMatchObject({ dir: folder, buildsInto: false });
    ctx.expect.soft(readProjectConfig(folder)).toMatchObject({ captureFrom: "..", pulseMode: "module", captureConformance: false });
    ctx.expect.soft(readProjectConfig(folder).buildInto).toBeUndefined();
    const saved = snapshot(code, []);
    ctx.expect.soft(await openProject(code)).toMatchObject({ dir: folder, found: "plain-folder" });
    ctx.expect.soft(projectPlaceFor(join(code, "src"))).toMatchObject({ dir: folder, found: "built-into", buildsInto: false });
    ctx.expect.soft(changedFiles(saved, snapshot(code, []))).toEqual([]);
    ctx.expect.soft(changedFiles(before, saved).every((change) => change.startsWith("added plain/"))).toBe(true);
  });

  test.concurrent("an empty folder and a person's occupied plain folder are left alone", async (ctx) => {
    const project = useE2E(ctx).project("hello");
    const code = join(project.root, "notes");
    mkdirSync(code);
    ctx.expect.soft(await openProject(code, { buildInto: true })).toMatchObject({ dir: code, found: "none" });
    ctx.expect.soft(snapshot(code, []).size).toBe(0);
    mkdirSync(join(code, "plain"));
    writeFileSync(join(code, "plain", "notes.md"), "my notes");
    const before = snapshot(code, []);
    ctx.expect.soft(await openProject(code)).toMatchObject({ dir: code, found: "none", note: ctx.expect.stringContaining("plain") });
    ctx.expect.soft(changedFiles(before, snapshot(code, []))).toEqual([]);
  });

  test.concurrent("in-place adoption respects existing builds and moves scratch only after adoption", async (ctx) => {
    const project = useE2E(ctx).project("into");
    const folder = join(project.dir, "plain");
    writeFile(project, "plain/config.turri.yaml", "capture-from: ..\nmodule: tally.plain\n");
    writeFile(project, "plain/plain_modules/tally/code/app.py", "print(1)\n");
    writeFile(project, "plain/.turri/example.txt", "preserve this");
    ctx.expect.soft(await openProject(project.dir, { buildInto: true })).toMatchObject({ buildsInto: false, note: ctx.expect.stringContaining("tally") });
    ctx.expect.soft(turriDirOf(folder)).toBe(join(folder, ".turri"));
    rmSync(join(folder, "plain_modules"), { recursive: true });
    ctx.expect.soft(await openProject(project.dir, { buildInto: true })).toMatchObject({ buildsInto: true, codebase: project.dir });
    ctx.expect.soft(readProjectConfig(folder).buildInto).toBe("..");
    ctx.expect.soft(turriDirOf(folder)).toBe(join(project.dir, ".turri"));
    ctx.expect.soft(readFileSync(join(project.dir, ".turri", "example.txt"), "utf8")).toBe("preserve this");
  });

  test.concurrent("a nearer module-only configuration takes precedence over a parent project", (ctx) => {
    const project = useE2E(ctx).project("hello");
    writeFile(project, "nested/config.turri.service.yaml", "review: false\n");
    writeFile(project, "nested/src/service.plain", "");
    const file = join(project.dir, "nested", "src", "service.plain");
    ctx.expect.soft(projectDirOf(file)).toBe(join(project.dir, "nested"));
    ctx.expect.soft(projectPlaceFor(join(project.dir, "nested", "src"))).toMatchObject({ found: "project", dir: join(project.dir, "nested") });
    rmSync(join(project.dir, "nested", "config.turri.service.yaml"));
    ctx.expect.soft(projectDirOf(file)).toBe(project.dir);
  });
});

describe("settings and module ownership", () => {
  test.concurrent("a module inherits its base's testing settings until it gets its own file", (ctx) => {
    const project = useE2E(ctx).project("chain", { "parallel-jobs": 3, "test-dir": "default cases", review: false });
    const app = join(project.dir, "app.plain");
    setConfig(project, { "test-dir": "base cases", "parallel-jobs": 8, review: true }, "config.turri.base.yaml");
    ctx.expect.soft(configForPlainFile(app)).toMatchObject({ parallelJobs: 3, review: true });
    ctx.expect.soft(testDirOf(app)).toBe(join(project.dir, "base cases"));
    setConfig(project, { "test-dir": "own cases" }, "config.turri.app.yaml");
    ctx.expect.soft(configForPlainFile(app)).toMatchObject({ parallelJobs: 3, review: false });
    ctx.expect.soft(testDirOf(app)).toBe(join(project.dir, "own cases"));
    ctx.expect.soft(testDirOf(join(project.dir, "base.plain"))).toBe(join(project.dir, "base cases"));
  });

  test.concurrent("the CLI and SDK report both conflicting base configs and accept an explicit choice", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("chain");
    writeFile(project, "top.plain", "---\nbase: app\n---\n\n***implementation reqs***\n\n- Python.\n\n***functional specs***\n\n# summary\nPrint a summary.\n");
    const file = join(project.dir, "top.plain");
    for (const name of ["base", "app"]) setConfig(project, { "test-dir": name }, `config.turri.${name}.yaml`);
    const sdk = checkModule(file);
    const cli = await e2e.turri(project, ["parse", "top.plain", "--json"]);
    ctx.expect.soft(sdk.ok).toBe(false);
    ctx.expect.soft(cli.code).toBe(1);
    for (const name of ["base", "app", "top"]) {
      ctx.expect.soft(sdk.error).toContain(`config.turri.${name}.yaml`);
      ctx.expect.soft(cli.output).toContain(`config.turri.${name}.yaml`);
    }
    setConfig(project, { "test-dir": "cases" }, "config.turri.top.yaml");
    ctx.expect.soft(checkModule(file).ok).toBe(true);
    ctx.expect.soft((await e2e.turri(project, ["parse", "top.plain", "--json"])).code).toBe(0);
  });

  test.concurrent("global, project and module config merge lists but keep project ownership and limits local", async (ctx) => {
    const project = useE2E(ctx).project("hello");
    mkdirSync(join(project.root, "home"));
    writeFileSync(
      join(project.root, "home", "config.turri.yaml"),
      "module: wrong.plain\nbuild-into: ../wrong\ncapture-from: ../wrong\nagent-env:\n  vars: [GLOBAL, SHARED]\ntoolchains: [git]\ncoding-model: maker/base:low\n",
    );
    writeFile(project, "config.turri.yaml", "parallel-jobs: 3\nreview: false\nagent-env:\n  vars: [SHARED, LOCAL]\n  files: [.env]\ntoolchains: [git, node]\n");
    writeFile(
      project,
      "config.turri.hello.yaml",
      "module: other.plain\nparallel-jobs: 7\nreview: true\ncoding-model: ':high'\nagent-env:\n  files: [.env, module.env]\n  vars: [LOCAL, OWN]\ntoolchains: [node, python]\n",
    );
    ctx.expect.soft(await inHost(project, "layeredConfig", ctx.signal)).toEqual({
      vars: ["GLOBAL", "SHARED", "LOCAL", "OWN"],
      files: [".env", "module.env"],
      tools: ["git", "node", "python"],
      parallel: 3,
      coding: { model: "maker/base", thinking: "high" },
      review: true,
    });
  });

  test.concurrent("the first settings write adopts the whole legacy family and a refused edit changes nothing", async (ctx) => {
    const project = useE2E(ctx).project("chain");
    renameSync(join(project.dir, "config.turri.yaml"), join(project.dir, "config.yaml"));
    writeFile(project, "config.base.yaml", "# retain me\ntest-dir: shared\n");
    ctx.expect.soft(configFilesOf(project.dir)).toEqual(["config.base.yaml", "config.yaml"].map((name) => join(project.dir, name)));
    const result = await inHost(project, "settings", ctx.signal);
    ctx.expect.soft(result).toMatchObject({ initial: 2, refused: true, current: 3 });
    ctx.expect.soft(readFileSync(join(project.dir, "config.yaml"), "utf8")).toBe(result.before);
    ctx.expect.soft(readFileSync(join(project.dir, "config.turri.yaml"), "utf8")).toBe(result.adopted);
    ctx.expect.soft(readFileSync(join(project.dir, "config.turri.base.yaml"), "utf8")).toBe("# retain me\ntest-dir: shared\n");
    writeFile(project, "config.base.yaml", "test-dir: obsolete\n");
    ctx.expect.soft(testDirOf(join(project.dir, "app.plain"))).toBe(join(project.dir, "shared"));
  });

  test.concurrent("an invalid setting is distinct from an unset one and a repair is visible immediately", (ctx) => {
    const project = useE2E(ctx).project("hello");
    writeFile(project, "config.turri.yaml", "review: sometimes\n");
    ctx.expect.soft(readSetting(project.dir, "command-timeout")).toBeUndefined();
    let failure: unknown;
    try {
      readSetting(project.dir, "review");
    } catch (error) {
      failure = error;
    }
    ctx.expect.soft(isTurriError(failure, "config-invalid")).toBe(true);
    ctx.expect.soft(String(failure)).toContain("review");
    setConfig(project, { review: false });
    ctx.expect.soft(readSetting(project.dir, "review")).toBe(false);
  });

  test.concurrent("saving pulse mode supersedes its override while the review override lasts until disposal", async (ctx) => {
    const project = useE2E(ctx).project("hello", { review: false, "pulse-mode": "auto" });
    ctx.expect.soft(await inHost(project, "overrides", ctx.signal)).toEqual({
      during: { review: true, pulseMode: "module" },
      edited: { review: true, pulseMode: "auto" },
      after: { review: false, pulseMode: "auto" },
    });
    ctx.expect.soft(readSetting(project.dir, "pulse-mode")).toBe("auto");
  });
});

describe("project inventory and readiness", () => {
  test.concurrent("the editor graph follows both directions of imports, bases and concept references", (ctx) => {
    const project = useE2E(ctx).project("chain");
    writeFile(project, "template/terms.plain", "***definitions***\n\n- :Label: is a heading.\n");
    editFile(
      project,
      "app.plain",
      (text) => text.replace("imports:", "imports:\n  - terms") + "\nPrint a :Label: before each count and repeat the :Label: at the end.\n",
    );
    const graph = plainGraph(project.dir);
    const app = graph.modules.find((m) => m.module === "app");
    const appLink = { name: "app", file: join(project.dir, "app.plain") };
    ctx.expect.soft(app?.error).toBeUndefined();
    ctx.expect.soft(app?.imports).toContainEqual({ name: "terms", file: join(project.dir, "template", "terms.plain") });
    ctx.expect.soft(app?.base).toContainEqual({ name: "base", file: join(project.dir, "base.plain") });
    ctx.expect.soft(graph.modules.find((m) => m.module === "terms")?.importedBy).toContainEqual(appLink);
    ctx.expect.soft(graph.modules.find((m) => m.module === "base")?.baseOf).toContainEqual(appLink);
    const item = graph.items.find((i) => i.funcId === "count-lines")!;
    const label = graph.concepts.find((c) => c.concept === ":Label:")!;
    ctx.expect.soft(label).toMatchObject({ module: "terms", text: "is a heading.", usedBy: [item.id] });
    ctx.expect.soft(label.definition).toBe(`${join(project.dir, "template", "terms.plain")}:3`);
    ctx.expect.soft(item.uses.filter((u) => u.concept === ":Label:")).toEqual([{ concept: ":Label:", definition: label.definition }]);
  });

  test.concurrent("moving a test root detaches stale scenarios and the graph links the replacement by identity", (ctx) => {
    const project = useE2E(ctx).project("hello", { "test-dir": "cases" });
    const scenario = (id: string) => `---\nmodule: hello\nfunc_id: say-hello\n---\n\n***acceptance tests***\n\n# ${id}\nPrint hello.\n`;
    writeFile(project, "cases/hello/first.plain", scenario("original"));
    const initial = plainGraph(project.dir);
    const original = initial.items.find((i) => i.funcId === "say-hello")!;
    ctx.expect.soft(initial.testPlainFiles[0]?.item).toBe(original.id);
    ctx.expect.soft(original.scenarios?.acceptance.map((s) => s.id)).toEqual(["original"]);
    setConfig(project, { "test-dir": "new" }, "config.turri.hello.yaml");
    writeFile(project, "new/hello/other.plain", scenario("replacement"));
    const graph = plainGraph(project.dir);
    const item = graph.items.find((i) => i.funcId === "say-hello")!;
    ctx.expect.soft(item.id).toBe(original.id);
    ctx.expect.soft(item.scenarios?.acceptance).toEqual([{ id: "replacement", text: "Print hello.", line: 8 }]);
    ctx.expect
      .soft(graph.testPlainFiles.find((t) => t.file === join(project.dir, "cases", "hello", "first.plain")))
      .toMatchObject({ item: null, error: ctx.expect.stringContaining("new") });
    ctx.expect.soft(graph.testPlainFiles.find((t) => t.file === join(project.dir, "new", "hello", "other.plain"))?.item).toBe(item.id);
  });

  test.concurrent("the inventory separates templates, modules and misplaced scenarios across changing test roots", (ctx) => {
    const project = useE2E(ctx).project("hello", { "test-dir": "cases" });
    writeFile(project, "template/terms.plain", "***definitions***\n\n- :Label: is a heading.\n");
    editFile(project, "hello.plain", (text) => text.replace("imports:", "imports:\n  - terms"));
    const scenario = "---\nmodule: hello\nfunc_id: say-hello\n---\n***acceptance tests***\n# greet\nPrint hello.\n";
    writeFile(project, "cases/hello/greet.plain", scenario);
    const initial = projectFiles(project.dir);
    ctx.expect.soft(initial.modules).toEqual([join(project.dir, "hello.plain")]);
    ctx.expect.soft(initial.imports).toContain(join(project.dir, "template", "terms.plain"));
    ctx.expect.soft(initial.testPlainFiles).toEqual([{ path: join(project.dir, "cases", "hello", "greet.plain"), module: "hello" }]);
    setConfig(project, { "test-dir": "examples" }, "config.turri.hello.yaml");
    writeFile(project, "examples/hello/new.plain", scenario);
    const files = projectFiles(project.dir);
    ctx.expect.soft(files.config).toContain(join(project.dir, "config.turri.hello.yaml"));
    ctx.expect.soft(files.testPlainFiles).toHaveLength(2);
    ctx.expect.soft(files.testPlainFiles[0]?.problem).toContain("examples");
    ctx.expect.soft(files.testPlainFiles[1]).toMatchObject({ path: join(project.dir, "examples", "hello", "new.plain"), module: "hello" });
  });

  test.concurrent("a missing base folder warns without creating it and the warning clears when supplied", (ctx) => {
    const project = useE2E(ctx).project("hello", { "base-folder": "starting files" });
    const file = join(project.dir, "hello.plain");
    const missing = checkModule(file);
    ctx.expect.soft(missing.ok).toBe(true);
    ctx.expect.soft(missing.warnings?.join(" ")).toContain("starting files");
    ctx.expect.soft(existsSync(join(project.dir, "starting files"))).toBe(false);
    writeFile(project, "starting files/README.md", "seed");
    ctx.expect.soft(checkModule(file).warnings ?? []).toEqual([]);
  });
});
