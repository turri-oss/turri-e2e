import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * What the suite does differently on Windows, where there are no signals and no process groups. A turri runs on a
 * console of its own - scripts/e2e-console.cs - that Ctrl-C is typed at; a process's own group is its process tree.
 */
export const WINDOWS = process.platform === "win32";

const CONSOLE_SOURCE = join(dirname(dirname(fileURLToPath(import.meta.url))), "scripts", "e2e-console.cs");
const CONSOLE_DIR = join(tmpdir(), "turri-e2e-console");

/** The console program, built from its source the first time a machine needs it - one build a source, shared. */
export function consoleProgram(): string {
  const source = readFileSync(CONSOLE_SOURCE, "utf8");
  const program = join(CONSOLE_DIR, `e2e-console-${createHash("sha256").update(source).digest("hex").slice(0, 12)}.exe`);
  if (existsSync(program)) return program;
  mkdirSync(CONSOLE_DIR, { recursive: true });
  const building = `${program}.${process.pid}.exe`;
  const script = `Add-Type -TypeDefinition (Get-Content -Raw -LiteralPath $env:E2E_CONSOLE_SOURCE) -OutputAssembly $env:E2E_CONSOLE_PROGRAM -OutputType ConsoleApplication`;
  const built = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], {
    encoding: "utf8",
    windowsHide: true,
    env: { ...process.env, E2E_CONSOLE_SOURCE: CONSOLE_SOURCE, E2E_CONSOLE_PROGRAM: building },
  });
  if (built.status !== 0 || !existsSync(building)) throw new Error(`Could not build ${CONSOLE_SOURCE}:\n${built.stdout}${built.stderr}`);
  try {
    renameSync(building, program);
  } catch {
    // Another worker built it first.
    rmSync(building, { force: true });
  }
  return program;
}

let pidFiles = 0;

/** A pid file for one run of the console program: where it writes the pid of the program it started. */
export function consolePidFile(): string {
  mkdirSync(join(CONSOLE_DIR, "pids"), { recursive: true });
  return join(CONSOLE_DIR, "pids", `${process.pid}-${Date.now()}-${++pidFiles}`);
}

/**
 * The pid the console program wrote: the program it runs, once started - waited for, as `pid` is read at once. Undefined
 * when the console left without starting it.
 */
export function readConsolePid(pidFile: string, consolePid: number): number | undefined {
  const until = Date.now() + 60_000;
  for (;;) {
    if (existsSync(pidFile)) {
      const pid = Number(readFileSync(pidFile, "utf8").trim());
      rmSync(pidFile, { force: true });
      if (Number.isInteger(pid) && pid > 0) return pid;
    }
    if (!alive(consolePid) || Date.now() > until) return undefined;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  }
}

/** Ctrl-C, typed at the console a process is on - every process on that console gets it. */
export function ctrlC(consolePid: number): void {
  spawnSync(consoleProgram(), ["ctrl-c", String(consolePid)], { stdio: "ignore", windowsHide: true, timeout: 30_000 });
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

interface WindowsProcess {
  pid: number;
  parent: number;
  command: string;
}

let table: { at: number; processes: WindowsProcess[] } | undefined;

/** Every process on the machine, its parent and its command line - looked at once a half-second at most. */
export function processTable(): WindowsProcess[] {
  if (table !== undefined && Date.now() - table.at < 500) return table.processes;
  const script = 'Get-CimInstance Win32_Process | ForEach-Object { "{0}`t{1}`t{2}" -f $_.ProcessId, $_.ParentProcessId, $_.CommandLine }';
  const listed = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  if (listed.status !== 0) throw new Error(`Could not list this machine's processes:\n${listed.stderr}`);
  const processes = (listed.stdout ?? "")
    .split(/\r?\n/)
    .map((line) => line.split("\t"))
    .filter((fields) => fields.length >= 2 && /^\d+$/.test(fields[0]!))
    .map(([pid, parent, ...command]) => ({ pid: Number(pid), parent: Number(parent), command: command.join("\t") }))
    .filter((found) => found.pid !== listed.pid);
  table = { at: Date.now(), processes };
  return processes;
}

/**
 * A process and what it started, and what they started, alive now - Windows' process group. A process whose parent has
 * left still names it, so what a process left running is found after it is gone.
 */
export function processTree(root: number): number[] {
  const processes = processTable();
  const tree = new Set<number>([root]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const found of processes) {
      if (!tree.has(found.pid) && tree.has(found.parent) && found.pid !== found.parent) {
        tree.add(found.pid);
        grew = true;
      }
    }
  }
  const running = new Set(processes.map((found) => found.pid));
  return [...tree].filter((pid) => running.has(pid) && pid !== process.pid);
}

/** A process tree killed whole - what is left of it, whether or not its root is. */
export function killTree(root: number): void {
  table = undefined;
  for (const pid of processTree(root)) spawnSync("taskkill", ["/F", "/PID", String(pid)], { stdio: "ignore", windowsHide: true });
  table = undefined;
}

/** A path as Windows command lines write it, either slash, in either case: for looking for one. */
export function comparablePath(path: string): string {
  return path.replaceAll("\\", "/").toLowerCase();
}
