import { setTimeout as sleep } from "node:timers/promises";
import type { E2E } from "./e2e.ts";
import { answers, launchRecords, waitUntil, type LaunchRecord } from "./processes.ts";
import type { Project } from "./project.ts";
import { ledgerRunOf, runEntries } from "./read.ts";
import type { RunningTurri, TurriResult } from "./turri.ts";

/** A `turri launch` in the foreground: how its launch ended, and what it left running. */
export interface LaunchUnderWay {
  running: RunningTurri;
  ended: Promise<TurriResult>;
  port: number;
  /** The launch's end as the ledger has it - launched, failed... - or undefined when turri exited first. */
  status: string | undefined;
  /** What this turri's launch recorded as running, in `.turri/launch/running/`. */
  records: LaunchRecord[];
  /** Whether something answered at the port's /health once it said it launched. */
  served: boolean;
}

/** The guidance that gives a launch a port of its own: parallel launches never want the same one by chance. */
export function portGuidance(port: number): string {
  return `Serve it on port ${port}: start it with PORT=${port}, and nowhere else.`;
}

/**
 * `turri launch <module>.plain` on a given port, until its launch ends: launched or failed, turri staying in the
 * foreground with what it started.
 */
export async function launchOn(e2e: E2E, project: Project, plainFile: string, port: number, guidance = portGuidance(port)): Promise<LaunchUnderWay> {
  const { running, ended } = await e2e.start(project, ["launch", plainFile, "--guidance", guidance]);
  let exited = false;
  void running.done.then(() => (exited = true));
  let status: string | undefined;
  await waitUntil(
    () => {
      if (exited) return true;
      const run = ledgerRunOf(project.dir, running.pid);
      const finished = run === undefined ? undefined : runEntries(project.dir, run).find((entry) => entry.kind === "launch.finished");
      if (finished?.kind === "launch.finished") status = finished.status;
      return status !== undefined;
    },
    { timeoutMs: 20 * 60_000, everyMs: 1000, signal: e2e.ctx.signal },
  );
  let records: LaunchRecord[] = [];
  let served = false;
  if (status === "launched") {
    records = launchRecords(project.dir).filter((record) => record.turri === undefined || record.turri === running.pid);
    served = await waitUntil(() => answers(`http://127.0.0.1:${port}/health`), { timeoutMs: 60_000, everyMs: 1000 });
  }
  return { running, ended, port, status, records, served };
}

/** Ctrl-C to a launch in the foreground: the turri that ended, or undefined when it did not within 90 seconds. */
export async function stopLaunch(launch: LaunchUnderWay): Promise<TurriResult | undefined> {
  launch.running.signal("SIGINT");
  return Promise.race([launch.ended, sleep(90_000).then(() => undefined)]);
}
