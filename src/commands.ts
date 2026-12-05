import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";
import { whenEnded } from "./ended.ts";
import { plainText } from "./turri.ts";
import { killTree, WINDOWS } from "./windows.ts";

export interface CommandResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  /** Standard output and error, as they came. */
  output: string;
  /** Standard output alone. */
  stdout: string;
  timedOut: boolean;
}

/**
 * Run a command that is not turri - a testing script, the built tool - without blocking the other tests of the file,
 * in a process group of its own - on Windows, its process tree - killed whole when it takes longer than `timeoutMs`.
 */
export function runCommand(
  command: string,
  args: string[],
  options: { cwd: string; log?: string; timeoutMs?: number; env?: NodeJS.ProcessEnv; signal?: AbortSignal },
): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: options.cwd, env: options.env ?? process.env, stdio: ["ignore", "pipe", "pipe"], detached: !WINDOWS, windowsHide: true });
    let output = "";
    let stdout = "";
    let timedOut = false;
    const take = (chunk: Buffer, out: boolean) => {
      const text = plainText(chunk.toString("utf8"));
      output += text;
      if (out) stdout += text;
      if (options.log !== undefined) appendFileSync(options.log, text);
    };
    if (options.log !== undefined) appendFileSync(options.log, `$ ${command} ${args.join(" ")}    (in ${options.cwd})\n`);
    child.stdout.on("data", (chunk: Buffer) => take(chunk, true));
    child.stderr.on("data", (chunk: Buffer) => take(chunk, false));
    const killGroup = () => {
      if (WINDOWS) {
        if (child.pid !== undefined) killTree(child.pid);
        return;
      }
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      } catch {
        // Gone already.
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup();
    }, options.timeoutMs ?? 15 * 60_000);
    options.signal?.addEventListener("abort", killGroup, { once: true });
    whenEnded(child).then(({ code, signal }) => {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", killGroup);
      if (options.log !== undefined) appendFileSync(options.log, `\n[exit ${code ?? signal}${timedOut ? ", timed out" : ""}]\n\n`);
      resolve({ code, signal, output, stdout, timedOut });
    }, (error: unknown) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

/** The last lines of an output, for a failure message. */
export function tail(output: string, lines = 30): string {
  return output.trimEnd().split("\n").slice(-lines).join("\n");
}
