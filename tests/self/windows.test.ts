import { spawn } from "node:child_process";
import { describe, expect, it } from "vitest";
import { whenEnded } from "../../src/ended.ts";
import { waitUntil } from "../../src/processes.ts";
import { comparablePath, consolePidFile, consoleProgram, ctrlC, killTree, processTree, readConsolePid, WINDOWS } from "../../src/windows.ts";

describe("a path, as Windows command lines write it", () => {
  it("reads the same in either slash and either case", () => {
    expect(comparablePath("C:\\Users\\Me\\AppData\\Local\\Temp\\turri-e2e\\cli-x")).toBe(comparablePath("c:/users/me/appdata/local/temp/turri-e2e/cli-x"));
  });
});

/** A program on the suite's console, as turri runs on Windows: it says when it is up, and exits 130 on Ctrl-C. */
function onConsole(script: string) {
  const pidFile = consolePidFile();
  const child = spawn(consoleProgram(), ["run", pidFile, process.execPath, "-e", script], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let output = "";
  child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString("utf8")));
  const ended = whenEnded(child).then(({ code }) => code);
  return { child, pid: readConsolePid(pidFile, child.pid!), ended, output: () => output };
}

const LISTENING = `process.on("SIGINT", () => process.exit(130)); console.log("up"); setInterval(() => {}, 1000);`;

describe.skipIf(!WINDOWS)("Windows' console", () => {
  it("types Ctrl-C at a program, which its handler hears, and exits as the program did", async () => {
    const program = onConsole(LISTENING);
    expect(program.pid).toBeGreaterThan(0);
    await waitUntil(() => program.output().includes("up"), { timeoutMs: 30_000, everyMs: 100 });
    ctrlC(program.child.pid!);
    expect(await program.ended).toBe(130);
  }, 60_000);

  it("sees a program killed outright end, though what it started runs on", async () => {
    // As a launch leaves its server: started through a shell, its output to a file, running past the program.
    const program = onConsole(`require("node:child_process").spawn("bash", ["-c", "sleep 60"], { stdio: ["ignore", require("node:fs").openSync(require("node:path").join(require("node:os").tmpdir(), "e2e-console-left.log"), "a"), "ignore"], windowsHide: true }).unref(); ${LISTENING}`);
    await waitUntil(() => program.output().includes("up"), { timeoutMs: 30_000, everyMs: 100 });
    const left = processTree(program.pid!).filter((pid) => pid !== program.pid);
    process.kill(program.pid!, "SIGKILL");
    const ended = await Promise.race([program.ended.then(() => true), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 15_000))]);
    for (const pid of left) killTree(pid);
    expect(ended).toBe(true);
  }, 60_000);

  it("finds a program's process tree, and kills it whole", async () => {
    const program = onConsole(`require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" }); ${LISTENING}`);
    await waitUntil(() => program.output().includes("up") && processTree(program.pid!).length === 2, { timeoutMs: 30_000, everyMs: 200 });
    const tree = processTree(program.pid!);
    expect(tree).toHaveLength(2);
    killTree(program.child.pid!);
    await program.ended;
    expect(await waitUntil(() => processTree(program.pid!).length === 0, { timeoutMs: 30_000, everyMs: 500 })).toBe(true);
  }, 60_000);
});
