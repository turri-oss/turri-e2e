import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterAll, describe, expect, it, vi } from "vitest";

const workDir = mkdtempSync(join(tmpdir(), "turri-e2e-slots-"));
vi.stubEnv("E2E_WORK_DIR", workDir);
vi.stubEnv("E2E_CONCURRENCY", "2");
const { withSlot } = await import("../../src/slots.ts");
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

describe("slots", () => {
  it("let no more runs go at once than the cap", async () => {
    let now = 0;
    let most = 0;
    const run = () =>
      withSlot(async () => {
        now += 1;
        most = Math.max(most, now);
        await sleep(300);
        now -= 1;
      });
    await Promise.all([run(), run(), run(), run(), run()]);
    expect(most).toBe(2);
  }, 30_000);
});
