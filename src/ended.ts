import type { ChildProcess } from "node:child_process";

/** How long a process's output is waited for after it exits. */
const OUTPUT_GRACE_MS = 2000;

/**
 * When a process has ended: once its output is all read - or, `OUTPUT_GRACE_MS` after it exits, once whatever it left
 * running still holds its pipes, as a server a killed turri's launch left does. On Windows that server holds them for
 * good, and the end of the process would never be seen.
 */
export function whenEnded(child: ChildProcess): Promise<{ code: number | null; signal: NodeJS.Signals | null }> {
  return new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", () => {
      const grace = setTimeout(() => {
        for (const stream of [child.stdin, child.stdout, child.stderr]) stream?.destroy();
      }, OUTPUT_GRACE_MS);
      child.on("close", () => clearTimeout(grace));
    });
    child.on("close", (code, signal) => resolve({ code, signal }));
  });
}
