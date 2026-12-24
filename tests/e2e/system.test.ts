import { execFile, spawnSync } from "node:child_process";
import { promisify } from "node:util";
import { checkNode, coreVersion, describeChecks, doctor, nodeVersionOk, verdictOf, type Check } from "@turri-dev/core/system";
import { describe, test } from "vitest";
import { useE2E, type E2E } from "./library.ts";
import { changedFiles, snapshot, writeFile, type Project } from "../../src/project.ts";
import { turriInstall } from "../../src/turri.ts";

function requiring(e2e: E2E, language: string): Project {
  const project = e2e.project("hello");
  writeFile(project, "config.turri.yaml", "module: hello.plain\nunittests-script: check.sh\n");
  writeFile(project, "hello.plain", `***implementation reqs***\n\n- Written in ${language}.\n\n***functional specs***\n\n# greet\nSay hello.\n`);
  writeFile(project, "check.sh", "#!/bin/bash\nnode --test\n");
  return project;
}

describe("the system contract", () => {
  test.concurrent("the runtime check accepts Node 22.19 and later including a newer major with a lower minor", (ctx) => {
    useE2E(ctx);
    for (const version of ["20.20.0", "22.18.99"]) ctx.expect.soft(nodeVersionOk(version), version).toBe(false);
    for (const version of ["22.19.0", "22.20.0", "24.0.0"]) ctx.expect.soft(nodeVersionOk(version), version).toBe(true);
    ctx.expect.soft(checkNode()).toMatchObject({ level: "ok", detail: ctx.expect.stringContaining(process.versions.node) });
  });

  test.concurrent("readiness counts only blockers and recovers as each is resolved", (ctx) => {
    useE2E(ctx);
    const info: Check = { level: "info", name: "Location", detail: "local" };
    const limit: Check = { level: "limited", name: "Network", detail: "offline" };
    const git: Check = { level: "missing", name: "git", detail: "not installed" };
    const bash: Check = { level: "missing", name: "bash", detail: "not installed" };
    ctx.expect.soft(verdictOf([git, info, bash, limit])).toMatchObject({ ready: false, limited: false, text: ctx.expect.stringMatching(/\b2\b/) });
    ctx.expect.soft(verdictOf([limit, git, info])).toMatchObject({ ready: false, limited: false, text: ctx.expect.stringMatching(/\b1\b/) });
    ctx.expect.soft(verdictOf([info, limit])).toMatchObject({ ready: true, limited: true });
    ctx.expect.soft(verdictOf([info, checkNode()])).toMatchObject({ ready: true, limited: false });
  });

  test.concurrent("plain reports keep findings with their remedies and omit obsolete fixes for passing checks", (ctx) => {
    useE2E(ctx);
    const checks: Check[] = [
      { level: "ok", name: "git", detail: "available", fix: "install git" },
      { level: "limited", name: "check.sh", detail: "incompatible", more: ["missing mvn", "missing pytest"], fix: "update check.sh" },
      { level: "missing", name: "compiler", detail: "too old", fix: "upgrade compiler" },
    ];
    const text = describeChecks(checks);
    ctx.expect.soft(text).not.toContain("install git");
    ctx.expect.soft(text).toMatch(/git.*available.*check\.sh.*incompatible.*missing mvn.*missing pytest.*update check\.sh.*compiler.*too old.*upgrade compiler/s);
    ctx.expect.soft(text.trim().endsWith(verdictOf(checks).text)).toBe(true);
  });

  test.concurrent("the CLI and SDK reject an unmet project runtime and identify the required version without changing files", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = requiring(e2e, "Node.js 999");
    const before = snapshot(project.dir, []);
    const checks = await doctor({ dir: project.dir, models: false });
    const requirement = checks.find((check) => check.name === "hello");
    ctx.expect.soft(requirement).toMatchObject({ level: "missing", fix: ctx.expect.stringMatching(/Node.*999/i) });
    ctx.expect.soft(verdictOf(checks).ready).toBe(false);
    const cli = await e2e.turri(project, ["doctor", "--no-models"]);
    ctx.expect.soft(cli.code, cli.output).toBe(1);
    ctx.expect.soft(cli.output).toMatch(/hello.*Node.*999/i);
    ctx.expect.soft(changedFiles(before, snapshot(project.dir, []))).toEqual([]);
  });

  test.concurrent("a project check uses the supplied path without leaking missing tools into another inspection", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = requiring(e2e, "Go 1.25");
    const env = { PATH: "" };
    const [machine, local] = await Promise.all([doctor({ env, models: false }), doctor({ dir: project.dir, env, models: false })]);
    ctx.expect.soft(machine.some((check) => check.name === "hello")).toBe(false);
    ctx.expect.soft(local.find((check) => check.name === "hello")).toMatchObject({ level: "missing", detail: ctx.expect.stringContaining("Go 1.25") });
    for (const name of ["bash", "git"]) ctx.expect.soft(machine.find((check) => check.name === name)?.level).toBe("missing");
  });

  test.concurrent("the CLI and SDK identify the same core and pi from an unrelated project", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("hello");
    const version = coreVersion();
    const cli = await e2e.turri(project, ["--version"]);
    ctx.expect.soft(cli.code, cli.output).toBe(0);
    ctx.expect.soft(version.version).toMatch(/^\d+\.\d+\.\d+/);
    ctx.expect.soft(version.pi).toMatch(/^\d+\.\d+\.\d+/);
    ctx.expect.soft(cli.output).toContain(`core ${version.version}`);
    ctx.expect.soft(cli.output).toContain(`pi ${version.pi}`);
  });

  test.concurrent("a host can distinguish limited operation from missing tools without asking a model", async (ctx) => {
    useE2E(ctx);
    const node = checkNode();
    const limited = { level: "limited" as const, name: "Network", detail: "offline" };
    ctx.expect.soft(verdictOf([node, limited])).toMatchObject({ ready: true, limited: true });

    const checks = await doctor({ env: { PATH: "" }, models: false });
    const git = checks.find((check) => check.name === "git");
    ctx.expect.soft(git).toMatchObject({ level: "missing", fix: ctx.expect.any(String) });
    if (!git) return;
    const report = [limited, git];
    const verdict = verdictOf(report);
    ctx.expect.soft(verdict).toMatchObject({ ready: false, limited: false });
    const text = describeChecks(report);
    ctx.expect.soft(text).toContain(git.detail);
    ctx.expect.soft(text).toContain(git.fix);
    ctx.expect.soft(text).toContain(verdict.text);
  });
});

// Only the public package and the disposable project enter the container. No host credentials or network.
const docker = process.env.E2E_DOCKER;
const available = docker === "1" || (docker !== "0" && spawnSync("docker", ["info", "--format", "{{.OSType}}"], { encoding: "utf8", timeout: 10000 }).stdout?.trim() === "linux");

async function inspectLinux(project: Project, nodeOnly = false): Promise<Check[]> {
  const { suiteCore, source } = turriInstall();
  const dir = "/project with spaces";
  const { stdout } = await promisify(execFile)("docker", [
    "run", "--rm", "--network", "none", "-v", `${suiteCore}:/core:ro`, "-v", `${project.dir}:${dir}:ro`, "-w", "/core",
    ...(nodeOnly ? ["-e", "PATH=/usr/local/bin"] : []),
    "node:24-bookworm", "node", ...(source ? ["--conditions=turri-source"] : []), "--input-type=module", "-e",
    `import { doctor } from '@turri-dev/core/system';
     console.log(JSON.stringify(await doctor({dir: process.argv[1], models: false})));`, dir,
  ], { timeout: 180_000 });
  return JSON.parse(stdout);
}

describe.skipIf(!available)("the system contract in isolated Linux environments (Docker)", () => {
  test.concurrent("a Node-only path loses git and bash but still satisfies the project runtime", async (ctx) => {
    const checks = await inspectLinux(requiring(useE2E(ctx), "Node.js 22"), true);
    for (const name of ["git", "bash"]) ctx.expect.soft(checks.find((check) => check.name === name)?.level).toBe("missing");
    ctx.expect.soft(checks.find((check) => check.name === "hello")?.level).toBe("ok");
  });

  test.concurrent("a machine with git and bash but no Go reports the missing project toolchain", async (ctx) => {
    const checks = await inspectLinux(requiring(useE2E(ctx), "Go 1.25"));
    for (const name of ["git", "bash"]) ctx.expect.soft(checks.find((check) => check.name === name)?.level).toBe("ok");
    ctx.expect.soft(checks.find((check) => check.name === "hello")).toMatchObject({ level: "missing", fix: ctx.expect.stringContaining("Go 1.25") });
  });

  test.concurrent("an installed but outdated runtime reports both the installed and required versions", async (ctx) => {
    const checks = await inspectLinux(requiring(useE2E(ctx), "Node.js 25"));
    const requirement = checks.find((check) => check.name === "hello");
    ctx.expect.soft(requirement?.level).toBe("missing");
    ctx.expect.soft(requirement?.detail).toMatch(/\b24\./);
    ctx.expect.soft(requirement?.fix).toMatch(/Node.*25/);
  });

  test.concurrent("a missing test command limits a compatible project while commands in comments do not", async (ctx) => {
    const project = requiring(useE2E(ctx), "Node.js 24");
    writeFile(project, "check.sh", "#!/bin/bash\n# pytest used to run here\nmvn test\n");
    const checks = await inspectLinux(project);
    ctx.expect.soft(checks.find((check) => check.name === "hello")?.level).toBe("ok");
    const script = checks.find((check) => check.name === "check.sh");
    ctx.expect.soft(script?.level).toBe("limited");
    ctx.expect.soft(script?.more?.join(" ")).toContain("mvn");
    ctx.expect.soft(script?.more?.join(" ")).not.toContain("pytest");
  });
});
