import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { appendFileSync, existsSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { consolePidFile, consoleProgram, ctrlC, killTree, readConsolePid, WINDOWS } from "./windows.ts";

const require = createRequire(import.meta.url);

/**
 * The turri the suite runs - its CLI as a black box, the `turri` binary - and the core it reads the results through.
 * By default the CLI installed in node_modules (a pinned release, or the checkouts `npm run link` links); `TURRI_BIN`
 * names another `bin/turri.mjs`.
 */
export interface TurriInstall {
  bin: string;
  cliDir: string;
  /** The core the CLI runs on. */
  cliCore: string;
  /** The core the suite reads the results through. */
  suiteCore: string;
  /** A checkout rather than a package: run from its TypeScript sources, with `--conditions=turri-source`. */
  source: boolean;
}

let found: TurriInstall | undefined;

export function turriInstall(): TurriInstall {
  if (found !== undefined) return found;
  const named = process.env.TURRI_BIN?.trim();
  let bin: string;
  try {
    bin = named ? resolve(named) : join(dirname(require.resolve("@turri-dev/cli/package.json")), "bin", "turri.mjs");
  } catch {
    throw new Error("No turri to test: link checkouts with `npm run link -- <cli> <core>`, install a release, or set TURRI_BIN.");
  }
  if (!existsSync(bin)) throw new Error(`No turri at ${bin}.`);
  const cliDir = dirname(dirname(realpathSync(bin)));
  const coreOf = (from: string) => realpathSync(dirname(createRequire(join(from, "package.json")).resolve("@turri-dev/core/package.json")));
  const cliCore = coreOf(cliDir);
  const suiteCore = realpathSync(dirname(require.resolve("@turri-dev/core/package.json")));
  found = { bin, cliDir, cliCore, suiteCore, source: existsSync(join(cliCore, "src", "api", "project.ts")) };
  return found;
}

/** What `turri` is run with: this process's environment, colour off, the ledger on, turri's sources when it is a checkout. */
export function turriEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0", ...extra };
  // The suite reads the ledger and asserts that the pulse logs are cleaned up: neither may be turned off from outside.
  delete env.TURRI_LEDGER;
  delete env.TURRI_DEBUG;
  for (const key of Object.keys(env)) if (key.startsWith("VITEST")) delete env[key];
  const options = (env.NODE_OPTIONS ?? "").split(/\s+/).filter((option) => option !== "" && option !== "--conditions=turri-source");
  if (turriInstall().source) options.push("--conditions=turri-source");
  if (options.length > 0) env.NODE_OPTIONS = options.join(" ");
  else delete env.NODE_OPTIONS;
  return env;
}

/** How a run of turri ended. */
export interface TurriResult {
  args: string[];
  cwd: string;
  pid: number;
  /**
   * Its exit code - null when a signal ended it. On Windows, which has no signals, a turri the suite terminated with
   * SIGKILL or SIGTERM - exit code 1 - is said to have ended by that signal, as it would elsewhere.
   */
  code: number | null;
  signal: NodeJS.Signals | null;
  /** Standard output and error, as they came, without colour. */
  output: string;
  ms: number;
}

const ANSI = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007]*\u0007/g;

export function plainText(text: string): string {
  return text.replace(ANSI, "");
}

/** A turri running: its own process group, its output as it comes, and how it ends. */
export interface RunningTurri {
  pid: number;
  child: ChildProcess;
  done: Promise<TurriResult>;
  output(): string;
  /**
   * A signal to turri alone - SIGINT as Ctrl-C, SIGKILL as a turri killed outright. On Windows SIGINT is Ctrl-C typed at
   * turri's console, and SIGKILL and SIGTERM terminate it; there is no other.
   */
  signal(signal: NodeJS.Signals): void;
  /** Everything left in turri's own process group - on Windows, its process tree - killed: cleanup, after the test has looked. */
  killGroup(): void;
}

export interface StartOptions {
  cwd: string;
  /** A file its output is appended to as it comes, kept with the project. */
  log?: string;
  /** What is typed at it: its standard input, closed after. None: /dev/null, as a run in CI has. */
  input?: string;
  env?: Record<string, string>;
  /**
   * Its standard input and output are a protocol - pi's rpc mode, a chat driven by JSON lines: stdin is left open for
   * the caller to write and close, and stdout is the caller's to read, not taken as output. Standard error still is.
   */
  protocol?: boolean;
  /**
   * Run in a terminal of its own - scripts/terminal.py, a pseudo-terminal - as a person runs it: its standard input is
   * typed at it and left open, and its standard output is its screen, the caller's to read, not taken as output.
   */
  terminal?: boolean;
}

/** The pseudo-terminal a `terminal` run is drawn on. */
const TERMINAL_SCRIPT = join(dirname(dirname(fileURLToPath(import.meta.url))), "scripts", "terminal.py");

export function startTurri(args: string[], options: StartOptions): RunningTurri {
  const { bin } = turriInstall();
  const started = Date.now();
  if (options.terminal === true && WINDOWS) throw new Error("A turri in a terminal of its own needs a pseudo-terminal: scripts/terminal.py runs on macOS and Linux only.");
  // Detached: a process group of its own, as a turri started from a shell has - what is left in it is turri's. Windows has
  // no process groups: there turri runs on a console of its own, hidden, that Ctrl-C can be typed at.
  const protocol = options.protocol === true || options.terminal === true;
  const pidFile = WINDOWS ? consolePidFile() : undefined;
  const [command, argv] =
    options.terminal === true
      ? ["python3", [TERMINAL_SCRIPT, process.execPath, bin, ...args]]
      : pidFile !== undefined
        ? [consoleProgram(), ["run", pidFile, process.execPath, bin, ...args]]
        : [process.execPath, [bin, ...args]];
  const child = spawn(command, argv, {
    cwd: options.cwd,
    env: turriEnv(options.env),
    stdio: [options.input === undefined && !protocol ? "ignore" : "pipe", "pipe", "pipe"],
    detached: !WINDOWS,
    windowsHide: true,
  });
  if (child.pid === undefined) throw new Error(`turri ${args.join(" ")} did not start.`);
  const childPid = child.pid;
  // turri's own pid, which its ledger names: on Windows the console's program, once it has started it.
  let turriPid: number | undefined = pidFile === undefined ? childPid : undefined;
  const pid = (): number => (turriPid ??= readConsolePid(pidFile!, childPid) ?? childPid);
  let terminatedWith: NodeJS.Signals | undefined;
  if (options.input !== undefined) child.stdin?.end(options.input);
  let output = "";
  const take = (chunk: Buffer) => {
    const text = plainText(chunk.toString("utf8"));
    output += text;
    if (options.log !== undefined) appendFileSync(options.log, text);
  };
  if (!protocol) child.stdout?.on("data", take);
  child.stderr?.on("data", take);
  if (options.log !== undefined) appendFileSync(options.log, `$ turri ${args.join(" ")}    (in ${options.cwd}, pid ${pid()})\n`);
  const done = new Promise<TurriResult>((resolveDone, reject) => {
    child.on("error", reject);
    child.on("close", (exitCode, exitSignal) => {
      const [code, signal] = terminatedWith !== undefined && exitCode === 1 ? [null, terminatedWith] : [exitCode, exitSignal];
      if (options.log !== undefined) appendFileSync(options.log, `\n[exit ${code ?? signal}]\n\n`);
      resolveDone({ args, cwd: options.cwd, pid: pid(), code, signal, output, ms: Date.now() - started });
    });
  });
  return {
    get pid() {
      return pid();
    },
    child,
    done,
    output: () => output,
    signal: (signal) => {
      if (WINDOWS) {
        if (signal === "SIGINT") return ctrlC(childPid);
        if (signal !== "SIGKILL" && signal !== "SIGTERM") throw new Error(`Windows has no ${signal}: turri can be stopped with Ctrl-C (SIGINT), or terminated (SIGKILL).`);
        terminatedWith = signal;
      }
      try {
        process.kill(pid(), signal);
      } catch {
        // Gone already.
      }
    },
    killGroup: () => {
      if (WINDOWS) {
        killTree(childPid);
        return killTree(pid());
      }
      try {
        process.kill(-childPid, "SIGKILL");
      } catch {
        // Nothing left in it.
      }
    },
  };
}

/** Run turri to its end. `signal`: the test's, which ends it when the test times out. */
export async function turri(args: string[], options: StartOptions & { signal?: AbortSignal }): Promise<TurriResult> {
  const running = startTurri(args, options);
  const stop = () => running.killGroup();
  options.signal?.addEventListener("abort", stop, { once: true });
  try {
    return await running.done;
  } finally {
    options.signal?.removeEventListener("abort", stop);
  }
}

/** `turri --version`: which turri, and which core and pi, this suite runs. */
export function turriVersion(): string {
  const { bin } = turriInstall();
  const result = spawnSync(process.execPath, [bin, "--version"], { env: turriEnv(), encoding: "utf8", timeout: 60_000 });
  return plainText(`${result.stdout}${result.stderr}`).trim();
}
