import { chmodSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { delimiter, join } from "node:path";
import { asksModels, describeChecks, doctor, nodeVersionOk, verdictOf, type Check } from "@turri-dev/core/system";
import { describe, test, type TestContext } from "vitest";
import { useE2E } from "./library.ts";
import { editFile, writeFile } from "../../src/project.ts";

function machine(ctx: TestContext, requirements: string) {
  const project = useE2E(ctx).project("hello");
  writeFile(project, "config.turri.yaml", "module: hello.plain\nunittests-script: check.sh\n");
  writeFile(project, "hello.plain", `***implementation reqs***\n\n- ${requirements}\n\n***functional specs***\n\n# greet\nSay hello.\n`);
  writeFile(project, "check.sh", "#!/bin/bash\nexit 0\n");
  const inspect = (env: NodeJS.ProcessEnv = { PATH: "" }) => doctor({ dir: project.dir, models: false, env });
  const requirement = async (env?: NodeJS.ProcessEnv) => (await inspect(env)).find((c) => c.name === "hello");
  return { project, inspect, requirement };
}

describe("tool discovery and version boundaries", () => {
  test.concurrent("independent modules keep separate missing toolchains in the same inspection", async (ctx) => {
    const { project, inspect } = machine(ctx, "Written in Go.");
    writeFile(project, "ui.plain", "***implementation reqs***\n\n- Use React and TypeScript.\n");
    const checks = await inspect();
    const hello = checks.find((c) => c.name === "hello"),
      ui = checks.find((c) => c.name === "ui");
    ctx.expect.soft(hello?.fix).toContain("Go");
    ctx.expect.soft(hello?.fix).not.toContain("Node");
    ctx.expect.soft(ui?.fix).toContain("Node");
    ctx.expect.soft(ui?.fix).not.toContain("Go");
  });

  test.concurrent("an absolute missing system command is reported once even behind a conditional", async (ctx) => {
    const { project, inspect } = machine(ctx, "Plain text.");
    const missing = "/usr/local/bin/turri-e2e-no-such-program";
    writeFile(project, "check.sh", `#!/bin/bash\ntrue && ${missing} --version\n${missing} check\n# /usr/local/bin/unused-command\n`);
    const script = (await inspect()).find((c) => c.name === "check.sh");
    ctx.expect.soft(script?.more).toEqual([ctx.expect.stringContaining(missing)]);
  });
  test.concurrent("a directory named for a tool does not satisfy its requirement or hide a later executable", async (ctx) => {
    const { project, requirement } = machine(ctx, "Written in Go.");
    const first = join(project.dir, "not tools");
    const last = join(project.dir, "orodja ž");
    const command = process.platform === "win32" ? "go.exe" : "go";
    mkdirSync(join(first, command), { recursive: true });
    ctx.expect.soft(await requirement({ PATH: first })).toMatchObject({ level: "missing" });
    writeFile(project, join("orodja ž", command), "#!/bin/sh\nexit 0\n");
    chmodSync(join(last, command), 0o755);
    ctx.expect.soft(await requirement({ PATH: ["", first, first, last, ""].join(delimiter) })).toMatchObject({ level: "ok" });
    rmSync(join(last, command));
    ctx.expect.soft(await requirement({ PATH: last })).toMatchObject({ level: "missing" });
  });

  // Windows uses PATHEXT rather than the POSIX execute permission and symlink creation may need elevation.
  test
    .skipIf(process.platform === "win32")
    .concurrent("a broken command link and a non-executable target recover when the executable bit is set", async (ctx) => {
      const { project, requirement } = machine(ctx, "Written in Go.");
      const file = join(project.dir, "compiler");
      symlinkSync(file, join(project.dir, "go"));
      const env = { PATH: project.dir };
      ctx.expect.soft((await requirement(env))?.level).toBe("missing");
      writeFile(project, "compiler", "#!/bin/sh\nexit 0\n");
      chmodSync(file, 0o644);
      ctx.expect.soft((await requirement(env))?.level).toBe("missing");
      chmodSync(file, 0o755);
      ctx.expect.soft((await requirement(env))?.level).toBe("ok");
    });

  // Mixed-case environment keys and PATHEXT are Windows command lookup rules.
  test.skipIf(process.platform !== "win32").concurrent("Windows honours mixed-case Path and custom executable extensions", async (ctx) => {
    const { project, requirement } = machine(ctx, "Written in Go.");
    writeFile(project, "go.special", "fixture");
    ctx.expect.soft((await requirement({ Path: project.dir, PathExt: ".EXE;.CMD" }))?.level).toBe("missing");
    ctx.expect.soft((await requirement({ Path: project.dir, PathExt: ".EXE;.SPECIAL" }))?.level).toBe("ok");
  });

  test.concurrent("one alternative compiler is sufficient for a C++ project", async (ctx) => {
    const { project, requirement } = machine(ctx, "Written in C++ with CMake.");
    ctx.expect.soft(await requirement()).toMatchObject({ level: "missing", fix: ctx.expect.stringContaining("C/C++") });
    const executable = process.platform === "win32" ? "clang.cmd" : "clang";
    writeFile(project, executable, "exit 0\n");
    chmodSync(join(project.dir, executable), 0o755);
    ctx.expect.soft((await requirement({ PATH: project.dir }))?.level).toBe("ok");
  });

  test.concurrent("the strictest repeated version pin wins independent of order", async (ctx) => {
    const { project, requirement } = machine(ctx, "Node.js 20.9, Node 20.12, Node.js 20.2.");
    const detail = await requirement();
    ctx.expect.soft(detail?.fix).toMatch(/Node 20\.12\b/);
    editFile(project, "hello.plain", (s) => s.replace("20.9, Node 20.12", "20.12, Node 20.9"));
    ctx.expect.soft((await requirement())?.fix).toBe(detail?.fix);
  });

  test.concurrent("doctor distinguishes equal and newer patch requirements on the installed runtime", async (ctx) => {
    const [major, minor, patch] = process.versions.node.split(".");
    const { project, requirement } = machine(ctx, `Node.js ${major}.${minor}.${patch}.`);
    ctx.expect.soft((await requirement(process.env))?.level).toBe("ok");
    const newer = `${major}.${minor}.${Number(patch) + 1}`;
    editFile(project, "hello.plain", (s) => s.replace(process.versions.node, newer));
    const result = await requirement(process.env);
    ctx.expect.soft(result?.level).toBe("missing");
    ctx.expect.soft(result?.detail).toContain(process.versions.node);
    ctx.expect.soft(result?.fix).toContain(newer);
  });

  test.concurrent("toolchain inference reads imported requirements but ignores vocabulary and functional examples", async (ctx) => {
    const { project, requirement } = machine(ctx, "Use plain files.");
    editFile(
      project,
      "hello.plain",
      (s) => `---\nimports: runtime\n---\n***definitions***\n\n- :Text: mentions Python and Java.\n\n${s.replace("Say hello.", "Print Rust and Go 1.21.")}`,
    );
    writeFile(project, "template/runtime.plain", "***implementation reqs***\n\n- Use TypeScript and React with npm.\n");
    const check = await requirement();
    ctx.expect.soft(check?.detail).toMatch(/Node.*typescript.*react.*npm/i);
    ctx.expect.soft(check?.detail).not.toMatch(/Python|Java|Rust|Go 1/);
    ctx.expect.soft(check?.fix?.match(/Node/g)).toHaveLength(1);
  });

  test.concurrent("unrelated prose does not require a Go compiler and a broken module does not suppress its sibling", async (ctx) => {
    const { project, inspect } = machine(ctx, "Let users go to the next page.");
    writeFile(project, "bad.plain", "***wrong***\n");
    writeFile(project, "other.plain", "***implementation reqs***\n\n- Written in Go.\n");
    const checks = await inspect();
    ctx.expect.soft(checks.map((c) => c.name)).not.toContain("hello");
    ctx.expect.soft(checks.find((c) => c.name === "other")).toMatchObject({ level: "missing", detail: ctx.expect.stringContaining("Go") });
  });

  test.concurrent("script inspection finds wrapped commands once and ignores assignments and comments", async (ctx) => {
    const { project, inspect } = machine(ctx, "Use plain text.");
    writeFile(
      project,
      "check.sh",
      "#!/bin/bash\r\n# cargo test\r\nFOO=bar timeout 12s mvn test && mvn verify # pytest\r\nexport VALUE=$(node --version)\r\nexec go test ./...\r\n",
    );
    const check = (await inspect()).find((c) => c.name === "check.sh");
    ctx.expect.soft(check?.level).toBe("limited");
    const messages = check?.more?.join(" ") ?? "";
    for (const tool of ["mvn", "node", "go"]) ctx.expect.soft(messages.match(new RegExp(`\\b${tool}\\b`, "g")), tool).toHaveLength(1);
    ctx.expect.soft(messages).not.toMatch(/cargo|pytest|FOO|VALUE/);
  });
});

describe("machine checks without a provider", () => {
  test.concurrent("a provider probe requires explicit opt-in and either a project or a named override", (ctx) => {
    const { dir, root } = useE2E(ctx).project("hello");
    ctx.expect.soft(asksModels({ dir })).toBe(false);
    ctx.expect.soft(asksModels({ models: true })).toBe(false);
    ctx.expect.soft(asksModels({ models: true, dir })).toBe(true);
    ctx.expect.soft(asksModels({ models: true, dir: root, overrides: { codingModel: "  " } })).toBe(false);
    ctx.expect.soft(asksModels({ models: true, dir: root, overrides: { judgeModel: "fixture/judge" } })).toBe(true);
    ctx.expect.soft(asksModels({ models: false, dir: root, overrides: { judgeModel: "fixture/judge" } })).toBe(false);
  });

  test.concurrent("the Node floor compares major and minor numerically without using the patch", (ctx) => {
    useE2E(ctx);
    for (const version of ["21.999.999", "22.9.100", "22.18.999", "22", ""]) ctx.expect.soft(nodeVersionOk(version), version).toBe(false);
    for (const version of ["22.19", "22.19.0", "22.100.0", "23.0.0"]) ctx.expect.soft(nodeVersionOk(version), version).toBe(true);
  });

  test.concurrent("an empty report is ready and repeated blockers with the same name are counted separately", (ctx) => {
    useE2E(ctx);
    ctx.expect.soft(verdictOf([])).toMatchObject({ ready: true, limited: false });
    ctx.expect.soft(describeChecks([]).trim()).toBe(verdictOf([]).text);
    const repeated: Check[] = [
      { name: "compiler", level: "missing", detail: "first" },
      { name: "compiler", level: "missing", detail: "second" },
    ];
    ctx.expect.soft(verdictOf(repeated)).toMatchObject({ ready: false, limited: false, text: ctx.expect.stringMatching(/\b2\b/) });
    ctx.expect.soft(describeChecks(repeated)).toMatch(/first[\s\S]*second/);
  });
});
