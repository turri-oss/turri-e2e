import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { settings } from "./settings.ts";

/**
 * The cap on runs that call a model, across every test file at once: vitest runs files in workers of their own, so the
 * cap is kept on disk - a slot a folder, taken by making it, which only one process can. A slot whose holder has died
 * is taken back. The provider's rate limits and the machine set the cap (`E2E_CONCURRENCY`), not vitest.
 */
function slotsDir(): string {
  return join(settings.workDir, "slots");
}

function holderGone(slot: string): boolean {
  let owner: number;
  try {
    owner = Number(readFileSync(join(slot, "owner"), "utf8").trim());
  } catch {
    // Made, its owner not written yet - or left by a process killed in between: stale once old.
    try {
      return Date.now() - statSync(slot).mtimeMs > 30_000;
    } catch {
      return false;
    }
  }
  try {
    process.kill(owner, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
}

/** Wait for a free slot and take it: the function given back gives it back. */
export async function takeSlot(signal?: AbortSignal): Promise<() => void> {
  mkdirSync(slotsDir(), { recursive: true });
  for (;;) {
    for (let i = 0; i < settings.concurrency; i++) {
      const slot = join(slotsDir(), `slot-${i}`);
      try {
        mkdirSync(slot);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        if (holderGone(slot)) rmSync(slot, { recursive: true, force: true });
        continue;
      }
      writeFileSync(join(slot, "owner"), `${process.pid}\n`);
      return () => rmSync(slot, { recursive: true, force: true });
    }
    signal?.throwIfAborted();
    await sleep(1000 + Math.random() * 1000);
  }
}

/** Do `work` - a run that calls a model - once a slot is free, and give the slot back however it ends. */
export async function withSlot<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  const release = await takeSlot(signal);
  try {
    return await work();
  } finally {
    release();
  }
}
