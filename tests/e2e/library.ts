import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, vi } from "vitest";

// Library scenarios also run alongside paid tests. Isolate just this file's Vitest worker so the
// public SDK sees fixture settings, even if a developer has global models, rules or template roots.
beforeAll(() => {
  const home = mkdtempSync(join(tmpdir(), "turri-library-"));
  vi.stubEnv("TURRI_HOME", home);
  vi.stubEnv("PI_CODING_AGENT_DIR", join(home, "pi"));
  vi.stubEnv("PLAIN_TEMPLATE_DIRS", undefined);
  vi.stubEnv("TURRI_DEBUG", undefined);
  vi.stubEnv("TURRI_COMMAND_TIMEOUT", undefined);
  return () => {
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  };
});

export { useE2E, type E2E } from "../../src/e2e.ts";
