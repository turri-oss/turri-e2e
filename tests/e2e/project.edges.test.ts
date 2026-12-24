import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  checkModule,
  checkModules,
  configFilesOf,
  configForPlainFile,
  configLines,
  configSettings,
  configuredModel,
  lastRun,
  openProject,
  projectFiles,
  projectPlaceFor,
  readConfigText,
  readProjectConfig,
  readSetting,
  skillModel,
  testDirOf,
  turriDirOf,
} from "@turri-dev/core/project";
import { describe, test } from "vitest";
import { useE2E } from "./library.ts";
import { changedFiles, editFile, setConfig, snapshot, writeFile } from "../../src/project.ts";
import { inHost } from "./host.ts";

const cfg = "config.turri.yaml";
const own = "config.turri.hello.yaml";

describe("config edits in a running project", () => {
  test.concurrent("only a positive environment timeout overrides the project's seconds and the SDK reports milliseconds", async (ctx) => {
    const p = useE2E(ctx).project("hello", { "command-timeout": 35 });
    ctx.expect.soft(await inHost(p, "timeouts", ctx.signal)).toEqual([35000, 250, 35000, 35000, 35000]);
  });

  test.concurrent("an edited settings catalogue cannot alter the next host's choices", (ctx) => {
    useE2E(ctx);
    const settings = configSettings();
    const rules = settings.find((s) => s.key === "rules-off")!.options!;
    const original = [...rules];
    rules.splice(0, rules.length, "renamed-by-view");
    settings.length = 0;
    const fresh = configSettings();
    ctx.expect.soft(fresh.find((s) => s.key === "rules-off")?.options).toEqual(original);
    ctx.expect.soft(fresh.find((s) => s.key === "sentinel")?.options).toEqual(["ask", "true", "false"]);
  });

  test.concurrent("configured model choices remain distinct from inherited effective skill models", (ctx) => {
    const p = useE2E(ctx).project("hello");
    writeFile(p, cfg, "harness-model: maker/harness:medium\nmodels:\n  chat: maker/chat:high\n  default: maker/default:low\n");
    ctx.expect.soft(readSetting(p.dir, "coding-model")).toBeUndefined();
    ctx.expect.soft(skillModel(p.dir, "harness")).toBe("maker/chat:high");
    ctx.expect.soft(skillModel(p.dir, "coding")).toBe("maker/default:low");
    setConfig(p, { "coding-model": "maker/explicit:medium" });
    ctx.expect.soft(skillModel(p.dir, "coding")).toBe("maker/explicit:medium");
  });

  test.concurrent("one modern module file prevents another tool's legacy project settings from leaking in", (ctx) => {
    const p = useE2E(ctx).project("hello");
    rmSync(join(p.dir, cfg));
    writeFile(p, "config.yaml", "module: foreign.plain\ntest-dir: foreign-tests\n");
    writeFile(p, own, "review: false\n");
    ctx.expect.soft(configFilesOf(p.dir)).toEqual([join(p.dir, own)]);
    ctx.expect.soft(readProjectConfig(p.dir).module).toBeUndefined();
    ctx.expect.soft(testDirOf(join(p.dir, "hello.plain"))).not.toBe(join(p.dir, "foreign-tests"));
  });
  test.concurrent("a duplicate key invalidates the whole file until repaired and names the second line", (ctx) => {
    const p = useE2E(ctx).project("hello");
    writeFile(p, cfg, "module: hello.plain\nreview: true\nreview: false\n");
    ctx.expect
      .soft(configLines(p.dir))
      .toContainEqual(ctx.expect.objectContaining({ kind: "broken", file: cfg, text: ctx.expect.stringMatching(/line 3.*review.*twice/) }));
    ctx.expect.soft(readProjectConfig(p.dir).module).toBeUndefined();
    writeFile(p, cfg, "module: hello.plain\nreview: false\n");
    ctx.expect.soft(configLines(p.dir).filter((l) => l.kind === "broken")).toEqual([]);
    ctx.expect.soft(readProjectConfig(p.dir)).toMatchObject({ module: "hello.plain", review: false });
  });

  test.concurrent("a partially written module config falls back to the project and recovers atomically", (ctx) => {
    const p = useE2E(ctx).project("hello", { review: false, "test-dir": "global-cases" });
    const file = join(p.dir, "hello.plain");
    writeFile(p, own, "review: true\ntest-dir: [bad\n");
    ctx.expect.soft(configLines(p.dir)).toContainEqual(ctx.expect.objectContaining({ file: own, kind: "broken" }));
    ctx.expect.soft(configForPlainFile(file)).toMatchObject({ review: false, testDir: "global-cases" });
    writeFile(p, own, "review: true\ntest-dir: repaired\n");
    ctx.expect.soft(configForPlainFile(file)).toMatchObject({ review: true, testDir: "repaired" });
    rmSync(join(p.dir, own));
    ctx.expect.soft(testDirOf(file)).toBe(join(p.dir, "global-cases"));
  });

  test.concurrent("migrating an old key preserves its comment and never touches an unrelated legacy file", (ctx) => {
    const p = useE2E(ctx).project("hello");
    writeFile(p, cfg, "# release-after-pulse: example\nrelease-after-pulse: true # local choice\n");
    writeFile(p, "config.yaml", "release-after-pulse: false\n");
    ctx.expect.soft(readProjectConfig(p.dir).launchAfterPulse).toBe(true);
    ctx.expect.soft(readConfigText(p.dir)).toBe("# release-after-pulse: example\nlaunch-after-pulse: true # local choice\n");
    ctx.expect.soft(configLines(p.dir).filter((line) => line.kind === "renamed")).toHaveLength(1);
    ctx.expect.soft(readFileSync(join(p.dir, "config.yaml"), "utf8")).toBe("release-after-pulse: false\n");
  });

  test.concurrent("coexisting old and new keys and unknown module keys are diagnosed without rewriting either file", (ctx) => {
    const p = useE2E(ctx).project("hello");
    writeFile(p, cfg, "release-after-pulse: true\nlaunch-after-pulse: false\n");
    writeFile(p, own, "unknown-setting: hello\nreview: true\n");
    const before = snapshot(p.dir, []);
    const lines = configLines(p.dir);
    ctx.expect.soft(lines).toContainEqual(ctx.expect.objectContaining({ kind: "old-beside-new", file: cfg }));
    ctx.expect.soft(lines).toContainEqual(ctx.expect.objectContaining({ kind: "unknown", file: own, text: ctx.expect.stringContaining("unknown-setting") }));
    ctx.expect.soft(readProjectConfig(p.dir, "hello")).toMatchObject({ launchAfterPulse: false, review: true });
    ctx.expect.soft(changedFiles(before, snapshot(p.dir, []))).toEqual([]);
  });

  test.concurrent("rapid equal-length changes and caller mutations cannot poison later config reads", (ctx) => {
    const p = useE2E(ctx).project("hello");
    writeFile(p, cfg, "test-dir: apple\nmodels:\n  coding: vendor/one:high\n");
    const first = readProjectConfig(p.dir);
    first.models!.coding!.model = "poison";
    ctx.expect.soft(readProjectConfig(p.dir).models?.coding?.model).toBe("vendor/one");
    writeFile(p, cfg, "test-dir: peach\nmodels:\n  coding: vendor/two:high\n");
    ctx.expect.soft(readProjectConfig(p.dir)).toMatchObject({ testDir: "peach", models: { coding: { model: "vendor/two" } } });
  });

  test.concurrent("all numeric settings accept their minimum and reject lower and fractional values without writing", async (ctx) => {
    const p = useE2E(ctx).project("hello");
    const { accepted, rejected, changed } = await inHost(p, "limits", ctx.signal);
    ctx.expect
      .soft(accepted)
      .toMatchObject({
        "compact-at": 1000,
        "command-timeout": 1,
        "parallel-jobs": 1,
        "turn-limit": 0,
        "ledger-keep": 0,
        "cache-keep": 0,
        "max-specs-per-pulse": 1,
        "max-lines-per-pulse": 1,
        "models.coding.turn-limit": 0,
      });
    for (const setting of configSettings().filter((s) => s.kind === "number")) {
      const min = setting.min!;
      ctx.expect.soft(accepted[setting.key], setting.key).toBe(min);
      for (const bad of [min - 1, min + 0.5]) ctx.expect.soft(rejected).toContain(`${setting.key}=${bad}`);
    }
    ctx.expect.soft(changed).toEqual([]);
  });

  test.concurrent("setting and unsetting nested values preserves neighbouring settings and comments", async (ctx) => {
    const p = useE2E(ctx).project("hello");
    writeFile(
      p,
      cfg,
      "# keep this heading\nsentinel: false\nreview: false # personal\nmodels:\n  coding: maker/base:low\n  planner: maker/plan\nagent-env:\n  files: [project.env]\n",
    );
    const { edited, final, written } = await inHost(p, "editSettings", ctx.signal);
    ctx.expect
      .soft(edited)
      .toMatchObject({
        commandTimeout: 180,
        models: { coding: { model: "maker/base", thinking: "low", turnLimit: 0 } },
        agentEnv: { files: ["project.env"], vars: ["ONE", "TWO"] },
      });
    ctx.expect
      .soft(final)
      .toMatchObject({
        models: { coding: { model: "maker/base", thinking: "low" }, planner: { model: "maker/plan" } },
        agentEnv: { files: ["project.env"], vars: [] },
      });
    ctx.expect.soft(final.models?.coding?.turnLimit).toBeUndefined();
    ctx.expect.soft(final.commandTimeout).toBeUndefined();
    ctx.expect.soft(written).toMatch(/# keep this heading[\s\S]*review: false # personal/);
  });

  test.concurrent("a global module, module-only concurrency and contradictory settings scopes are refused before writing", async (ctx) => {
    const p = useE2E(ctx).project("hello");
    const before = readConfigText(p.dir);
    const refused = await inHost(p, "refusedScopes", ctx.signal);
    ctx.expect.soft(refused).toHaveLength(3);
    ctx.expect.soft(readConfigText(p.dir)).toBe(before);
    ctx.expect.soft(existsSync(join(p.root, "home", cfg))).toBe(false);
    ctx.expect.soft(existsSync(join(p.dir, own))).toBe(false);
  });

  test.concurrent("explicitly saving review supersedes a conflicting session override", async (ctx) => {
    const p = useE2E(ctx).project("hello", { review: true });
    ctx.expect.soft(await inHost(p, "reviewChange", ctx.signal)).toEqual({ file: false, effective: false });
  });

  test.concurrent("a model version suffix survives a separate thinking level and per-role time limit", (ctx) => {
    const p = useE2E(ctx).project("hello");
    writeFile(p, cfg, "coding-model: provider/engine-v1:0\nmodels:\n  coding:\n    model: provider/engine-v2:0\n    thinking: high\n    turn-limit: 45\n");
    ctx.expect.soft(readSetting(p.dir, "coding-model")).toBe("provider/engine-v1:0");
    ctx.expect.soft(readSetting(p.dir, "models.coding")).toBe("provider/engine-v2:0:high");
    ctx.expect.soft(readSetting(p.dir, "models.coding.turn-limit")).toBe(45);
    ctx.expect.soft(configuredModel(readProjectConfig(p.dir), "models.coding")).toEqual({ model: "provider/engine-v2:0", thinking: "high" });
    ctx.expect.soft(skillModel(p.dir, "coding")).toBe("provider/engine-v2:0:high");
  });

  test.concurrent("a module can refine coding effort without replacing the chat model or inherited turn limit", (ctx) => {
    const p = useE2E(ctx).project("hello");
    writeFile(p, cfg, "models:\n  chat: vendor/chat:medium\n  coding:\n    model: vendor/code\n    turn-limit: 71\n");
    writeFile(p, own, "models:\n  chat: vendor/wrong\n  coding: ':high'\n");
    ctx.expect
      .soft(configForPlainFile(join(p.dir, "hello.plain")).models)
      .toMatchObject({ chat: { model: "vendor/chat", thinking: "medium" }, coding: { model: "vendor/code", thinking: "high", turnLimit: 71 } });
    ctx.expect.soft(readSetting(p.dir, "models.coding.turn-limit", { module: "hello" })).toBeUndefined();
  });
});

describe("project placement and test ownership", () => {
  test.concurrent("a project resolves a relative test root from its directory even when the caller is elsewhere", (ctx) => {
    const p = useE2E(ctx).project("hello", { "test-dir": "../external cases" });
    const dir = join(p.root, "external cases", "hello");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "example.plain"), "---\nmodule: hello\nfunc_id: say-hello\n---\n***conformance tests***\n# first\nSay hello.\n");
    const file = join(p.dir, "hello.plain");
    ctx.expect.soft(testDirOf(file)).toBe(join(p.root, "external cases"));
    ctx.expect.soft(checkModule(file).functionalSpecs).toMatchObject([{ conformance: 1, testPlainFiles: ["../external cases/hello/example.plain"] }]);
  });

  test.concurrent("two projects with identical module names retain independent config and scenario inventories", (ctx) => {
    const e2e = useE2E(ctx);
    const a = e2e.project("hello", { "test-dir": "first" });
    const b = e2e.project("hello", { "test-dir": "second" });
    writeFile(a, "first/hello/check.plain", "---\nmodule: hello\nfunc_id: say-hello\n---\n***acceptance tests***\n# hi\nGreet.\n");
    for (const p of [a, b, a]) {
      const n = p === a ? 1 : 0;
      ctx.expect.soft(projectFiles(p.dir).testPlainFiles).toHaveLength(n);
      ctx.expect.soft(checkModule(join(p.dir, "hello.plain")).functionalSpecs).toMatchObject([{ acceptance: n }]);
    }
  });
  test.concurrent("a codebase's unrelated config.yaml survives setting up a captured project", async (ctx) => {
    const { root } = useE2E(ctx).project("hello");
    const dir = join(root, "codebase");
    mkdirSync(dir);
    const text = "port: 4000\napp: custom\n";
    writeFileSync(join(dir, "config.yaml"), text);
    ctx.expect.soft(await openProject(dir)).toMatchObject({ found: "set-up", dir: join(dir, "plain"), codebase: dir });
    ctx.expect.soft(readFileSync(join(dir, "config.yaml"), "utf8")).toBe(text);
    ctx.expect.soft(existsSync(join(dir, cfg))).toBe(false);
  });

  test.concurrent("a folder of hidden metadata stays empty until it has a real source file", async (ctx) => {
    const { root } = useE2E(ctx).project("hello");
    const dir = join(root, "client");
    mkdirSync(dir);
    writeFileSync(join(dir, ".gitignore"), "build/\n");
    ctx.expect.soft((await openProject(dir)).found).toBe("none");
    writeFileSync(join(dir, "app.js"), "console.log(1)\n");
    ctx.expect.soft(projectPlaceFor(dir).found).toBe("set-up");
    ctx.expect.soft(existsSync(join(dir, "plain"))).toBe(false);
  });

  test.concurrent("a memento-only plain folder is discovered before project setup", async (ctx) => {
    const { root } = useE2E(ctx).project("hello");
    const dir = join(root, "package");
    const folder = join(dir, "plain");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "library.plain"), "***implementation reqs***\n\n- TypeScript.\n");
    const before = snapshot(dir, []);
    ctx.expect.soft(await openProject(dir)).toMatchObject({ found: "plain-folder", dir: folder });
    ctx.expect.soft(changedFiles(before, snapshot(dir, []))).toEqual([]);
  });

  test.concurrent("a copied project rebinds modules, templates, config and scenarios to its new path", (ctx) => {
    const e2e = useE2E(ctx);
    const p = e2e.project("hello");
    writeFile(p, "template/terms.plain", "***definitions***\n\n- :Tag: is text.\n");
    writeFile(p, "tests/hello/example.plain", "---\nmodule: hello\nfunc_id: say-hello\n---\n***acceptance tests***\n# example\nHello.\n");
    projectFiles(p.dir);
    const copy = e2e.copy(p, "relocated");
    rmSync(p.dir, { recursive: true });
    const files = projectFiles(copy.dir);
    ctx.expect.soft(files.modules).toEqual([join(copy.dir, "hello.plain")]);
    ctx.expect.soft(files.imports).toContain(join(copy.dir, "template", "terms.plain"));
    ctx.expect.soft(files.config).toEqual([join(copy.dir, cfg)]);
    ctx.expect.soft(files.testPlainFiles).toEqual([{ path: join(copy.dir, "tests", "hello", "example.plain"), module: "hello" }]);
    ctx.expect.soft(checkModule(files.modules[0]!).ok).toBe(true);
  });

  test.concurrent("a sibling build destination never moves project scratch into the application", (ctx) => {
    const p = useE2E(ctx).project("hello", { "build-into": "../project-sibling" });
    const app = join(p.root, "project-sibling");
    mkdirSync(app);
    ctx.expect.soft(projectPlaceFor(p.dir)).toMatchObject({ dir: p.dir, codebase: app, buildsInto: true });
    ctx.expect.soft(turriDirOf(p.dir)).toBe(join(p.dir, ".turri"));
    ctx.expect.soft(existsSync(join(app, ".turri"))).toBe(false);
  });

  test.concurrent("relocating scratch preserves files at both ends of a name collision", (ctx) => {
    const p = useE2E(ctx).project("into");
    writeFile(p, ".turri/owner.txt", "outer");
    writeFile(p, "plain/.turri/owner.txt", "inner");
    writeFile(p, "plain/.turri/unique.txt", "only copy");
    const folder = join(p.dir, "plain");
    ctx.expect.soft(turriDirOf(folder)).toBe(join(p.dir, ".turri"));
    ctx.expect.soft(readFileSync(join(p.dir, ".turri", "owner.txt"), "utf8")).toBe("outer");
    ctx.expect.soft(readFileSync(join(folder, ".turri", "owner.txt"), "utf8")).toBe("inner");
    ctx.expect.soft(readFileSync(join(p.dir, ".turri", "unique.txt"), "utf8")).toBe("only copy");
  });

  test.concurrent("a child project with its own settings beats the enclosing build destination", (ctx) => {
    const p = useE2E(ctx).project("into");
    writeFile(p, "app/config.turri.yaml", "module: sub.plain\n");
    writeFile(p, "app/src/file.txt", "child");
    ctx.expect.soft(projectPlaceFor(join(p.dir, "app", "src"))).toMatchObject({ dir: join(p.dir, "app"), found: "project" });
    rmSync(join(p.dir, "app", cfg));
    ctx.expect.soft(projectPlaceFor(join(p.dir, "app", "src"))).toMatchObject({ dir: join(p.dir, "plain"), found: "built-into", buildsInto: true });
  });

  test.concurrent("a build destination must exist and be a directory before its warning clears", (ctx) => {
    const p = useE2E(ctx).project("hello", { "build-into": "destination" });
    const folder = join(p.dir, "destination");
    const warnings = () => checkModule(join(p.dir, "hello.plain")).warnings?.join(" ") ?? "";
    ctx.expect.soft(warnings()).toMatch(/destination.*not there/);
    writeFile(p, "destination", "mine");
    ctx.expect.soft(warnings()).toMatch(/destination.*not a folder/);
    ctx.expect.soft(readFileSync(folder, "utf8")).toBe("mine");
    rmSync(folder);
    mkdirSync(folder);
    ctx.expect.soft(warnings()).toBe("");
  });

  test.concurrent("a seed folder conflicts with building in place unless the destination is the captured codebase", (ctx) => {
    const p = useE2E(ctx).project("hello", { "base-folder": "seed", "build-into": "app" });
    for (const folder of ["seed", "app"]) writeFile(p, `${folder}/notes.md`, "existing");
    const warnings = () => checkModule(join(p.dir, "hello.plain")).warnings?.join(" ") ?? "";
    ctx.expect.soft(warnings()).toMatch(/build-into.*base-folder/);
    setConfig(p, { "capture-from": "./app" });
    ctx.expect.soft(warnings()).toBe("");
  });

  test.concurrent("the host enables conformance in the inherited file that actually owns it", async (ctx) => {
    const p = useE2E(ctx).project("chain", { "conformance-tests": false });
    setConfig(p, { "conformance-tests": false }, "config.turri.base.yaml");
    const before = readConfigText(p.dir);
    ctx.expect.soft(await inHost(p, "conformance", ctx.signal)).toBe("config.turri.base.yaml");
    ctx.expect.soft(configForPlainFile(join(p.dir, "app.plain")).conformanceTests).toBe(true);
    ctx.expect.soft(readConfigText(p.dir)).toBe(before);
    ctx.expect.soft(existsSync(join(p.dir, "config.turri.app.yaml"))).toBe(false);
  });

  test.concurrent("a template's config never becomes the importing module's config", (ctx) => {
    const p = useE2E(ctx).project("hello", { "test-dir": "mine", review: false });
    writeFile(p, "template/common.plain", "***implementation reqs***\n\n- Use UTF-8.\n");
    editFile(p, "hello.plain", (s) => s.replace("imports:", "imports:\n  - common"));
    setConfig(p, { "test-dir": "other", review: true }, "config.turri.common.yaml");
    ctx.expect.soft(configForPlainFile(join(p.dir, "hello.plain"))).toMatchObject({ testDir: "mine", review: false });
    ctx.expect.soft(configFilesOf(p.dir)).toContain(join(p.dir, "config.turri.common.yaml"));
  });

  test.concurrent("a scenario's warnings follow conformance, requirements and script availability in order", (ctx) => {
    const p = useE2E(ctx).project("hello", { "conformance-tests": false });
    writeFile(p, "tests/hello/ok.plain", "---\nmodule: hello\nfunc_id: say-hello\n---\n***acceptance tests***\n# one\nExpect hello.\n");
    const warnings = () => checkModule(join(p.dir, "hello.plain")).warnings?.join(" ") ?? "";
    ctx.expect.soft(warnings()).toMatch(/conformance tests are off/i);
    setConfig(p, { "conformance-tests": true });
    ctx.expect.soft(warnings()).toMatch(/test reqs/i);
    editFile(p, "hello.plain", (s) => s.replace("***functional specs***", "***test reqs***\n\n- Use Python.\n\n***functional specs***"));
    ctx.expect.soft(warnings()).toMatch(/no conformance testing script/i);
    writeFile(p, "test_scripts/run_conformance_tests_python.sh", "#!/bin/bash\nexit 0\n");
    ctx.expect.soft(warnings()).toBe("");
  });

  test.concurrent("ambiguous conformance scripts name both candidates until a script is selected", (ctx) => {
    const p = useE2E(ctx).project("hello", { "conformance-tests": true });
    writeFile(p, "tests/hello/ok.plain", "---\nmodule: hello\nfunc_id: say-hello\n---\n***acceptance tests***\n# one\nExpect hello.\n");
    editFile(p, "hello.plain", (s) => s.replace("***functional specs***", "***test reqs***\n\n- Use Python.\n\n***functional specs***"));
    const names = ["run_conformance_tests_a.sh", "run_conformance_tests_b.sh"];
    for (const name of names) writeFile(p, name, "#!/bin/bash\nexit 0\n");
    const file = join(p.dir, "hello.plain");
    const warnings = checkModule(file).warnings?.join(" ");
    for (const name of names) ctx.expect.soft(warnings).toContain(name);
    setConfig(p, { "conformance-tests-script": names[1]! });
    ctx.expect.soft(checkModule(file).warnings ?? []).toEqual([]);
  });

  test.concurrent("scenario files remain distinct from modules when a test root overlaps a module override", (ctx) => {
    const p = useE2E(ctx).project("hello", { "test-dir": "cases" });
    setConfig(p, { "test-dir": "cases/new" }, own);
    writeFile(p, "cases/new/hello/ok.plain", "---\nmodule: hello\nfunc_id: say-hello\n---\n***acceptance tests***\n# one\nExpect hello.\n");
    ctx.expect.soft(projectFiles(p.dir).testPlainFiles).toHaveLength(1);
    ctx.expect.soft(checkModules(p.dir)).toMatchObject([{ ok: true, moduleName: "hello", functionalSpecs: [{ funcId: "say-hello", acceptance: 1 }] }]);
    ctx.expect.soft(checkModule(join(p.dir, "cases", "new", "hello", "ok.plain")).error).toMatch(/test plain file.*hello/);
  });

  test.concurrent("only a surviving conversation is offered after restart and a missing session is forgotten", async (ctx) => {
    const p = useE2E(ctx).project("hello");
    const { open } = await inHost(p, "persistChats", ctx.signal);
    const last = lastRun(p.dir);
    ctx.expect(last?.chats).toMatchObject([{ id: open, title: "Saved Survivor" }]);
    rmSync(last!.chats[0]!.sessionFile);
    ctx.expect.soft(lastRun(p.dir)).toBeUndefined();
  });
});
