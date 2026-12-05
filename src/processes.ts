import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { comparablePath, processTable, processTree, WINDOWS } from "./windows.ts";

/**
 * What runs on this machine, as turri leaves it. Each turri records the process groups it starts in
 * `$TMPDIR/turri-groups/<its pid>`, for the watcher that kills them when it is killed outright and the sweep at the next
 * start. Every turri on the machine shares the folder: the suite never stops a group, it only looks.
 */
export function groupRecordsDir(): string {
  return join(tmpdir(), "turri-groups");
}

/** The groups a turri has recorded, by its pid - none when it has none left, and its record is gone. */
export function recordedGroups(turriPid: number): number[] | undefined {
  const file = join(groupRecordsDir(), String(turriPid));
  if (!existsSync(file)) return undefined;
  try {
    return readFileSync(file, "utf8")
      .split("\n")
      .map((line) => Number(line.trim()))
      .filter((group) => Number.isInteger(group) && group > 0);
  } catch {
    return undefined;
  }
}

/** Whether a process is alive - one of another user's counts. */
export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Whether anything is left in a process group - on Windows, which has none, in the process tree of its pid. */
export function groupAlive(group: number): boolean {
  if (WINDOWS) return processTree(group).length > 0;
  try {
    process.kill(-group, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Every process whose command line names `path` - a server, a test run or an agent's command left behind in a project. */
export function processesNaming(path: string): string[] {
  if (WINDOWS) {
    const named = comparablePath(path);
    return processTable()
      .filter((found) => found.pid !== process.pid && comparablePath(found.command).includes(named))
      .map((found) => `${found.pid} ${found.command}`);
  }
  const listed = spawnSync("ps", ["-A", "-ww", "-o", "pid=,command="], { encoding: "utf8", env: { ...process.env, LC_ALL: "C" } });
  if (listed.status !== 0) return [];
  return listed.stdout
    .split("\n")
    .filter((line) => line.includes(path))
    .filter((line) => {
      const pid = Number(/^\s*(\d+)/.exec(line)?.[1]);
      return pid !== process.pid && !/\bps -A -ww\b/.test(line);
    })
    .map((line) => line.trim());
}

/** Wait until `check` holds, looking every `everyMs`; false when `timeoutMs` passed first. */
export async function waitUntil(check: () => boolean | Promise<boolean>, options: { timeoutMs: number; everyMs?: number; signal?: AbortSignal }): Promise<boolean> {
  const until = Date.now() + options.timeoutMs;
  for (;;) {
    if (await check()) return true;
    if (Date.now() >= until) return false;
    options.signal?.throwIfAborted();
    await sleep(options.everyMs ?? 1000);
  }
}

/** A port nothing listens on now - for a launch the test tells which port to serve on. */
export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

/** Whether anything answers HTTP at the URL - any status. */
export async function answers(url: string, timeoutMs = 3000): Promise<boolean> {
  try {
    await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    return true;
  } catch {
    return false;
  }
}

/** The launch records `.turri/launch/running/` holds: what turri's launches started and has not stopped. */
export interface LaunchRecord {
  pid: number;
  pgid?: number;
  name?: string;
  moduleName?: string;
  url?: string;
  turri?: number;
}

export function launchRecords(projectDir: string): LaunchRecord[] {
  const dir = join(projectDir, ".turri", "launch", "running");
  if (!existsSync(dir)) return [];
  const records: LaunchRecord[] = [];
  for (const name of readdirSync(dir).filter((file) => file.endsWith(".json"))) {
    try {
      records.push(JSON.parse(readFileSync(join(dir, name), "utf8")) as LaunchRecord);
    } catch {
      records.push({ pid: Number(name.replace(/\.json$/, "")) });
    }
  }
  return records;
}
