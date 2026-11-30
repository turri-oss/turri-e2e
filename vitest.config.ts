import { existsSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { defineConfig } from "vitest/config";

const timeoutMinutes = Number(process.env.E2E_TIMEOUT_MINUTES ?? 90);

/**
 * A core checkout (linked with `npm run link`) is read from its TypeScript sources, as turri's CLI runs it: the
 * `turri-source` condition. A released core ships only its compiled files, which the default conditions find.
 */
function coreConditions(): string[] {
  try {
    const core = realpathSync(dirname(createRequire(import.meta.url).resolve("@turri-dev/core/package.json")));
    return existsSync(join(core, "src", "api", "project.ts")) ? ["turri-source"] : [];
  } catch {
    return [];
  }
}

const conditions = coreConditions();

export default defineConfig({
  resolve: { conditions: [...conditions, "import", "module", "node", "default"] },
  ssr: { resolve: { conditions: [...conditions, "import", "node", "default"] } },
  test: {
    projects: [
      {
        extends: true,
        test: {
          // The suite's own helpers, with no model and no turri: fast, on every change to them.
          name: "self",
          include: ["tests/self/**/*.test.ts"],
        },
      },
      {
        extends: true,
        test: {
          // turri for real. Every test runs concurrently; the runs that call a model wait for a slot (E2E_CONCURRENCY).
          name: "e2e",
          include: ["tests/e2e/**/*.test.ts"],
          globalSetup: ["./e2e.setup.ts"],
          testTimeout: timeoutMinutes * 60_000,
          hookTimeout: timeoutMinutes * 60_000,
          maxConcurrency: 64,
          retry: 0,
        },
      },
    ],
  },
});
