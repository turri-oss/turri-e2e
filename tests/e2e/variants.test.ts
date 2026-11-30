import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "vitest";
import { runCommand, tail } from "../../src/commands.ts";
import { useE2E } from "../../src/e2e.ts";
import { settings } from "../../src/settings.ts";
import { turriEnv, turriInstall } from "../../src/turri.ts";
import { TALLY } from "./shared.ts";

describe("variants", () => {
  test.concurrent("with review on, every code pulse that landed was reviewed", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli", { review: true });
    const { runs } = await e2e.regenerateAndCheck(project, ["tally.plain"], TALLY, { before: e2e.snapshot(project) });
    for (const run of runs) {
      const code = new Set((run.report?.pulses.list ?? []).filter((pulse) => pulse.kind === "code" && pulse.landed).map((pulse) => pulse.id));
      for (const pulse of run.view?.pulses ?? []) {
        if (code.has(pulse.id)) ctx.expect.soft(pulse.reviews.length, `pulse ${pulse.id} landed unreviewed, with review on`).toBeGreaterThan(0);
      }
    }
    e2e.expectWithinBudget();
  });

  test.concurrent("turri doctor stops a run with no credentials for its models before it starts", async (ctx) => {
    // A machine with none of this one's model access: no provider keys, no AWS files, an empty pi sign-in.
    const home = mkdtempSync(join(tmpdir(), "turri-e2e-nocreds-"));
    ctx.onTestFinished(() => rmSync(home, { recursive: true, force: true }));
    mkdirSync(join(home, "pi"));
    const env = turriEnv({ HOME: home, PI_CODING_AGENT_DIR: join(home, "pi") });
    for (const key of Object.keys(env)) {
      if (/^(AWS_|ANTHROPIC|OPENAI|GEMINI|GOOGLE|AZURE|MISTRAL|GROQ|XAI|OPENROUTER|DEEPSEEK|CEREBRAS)/.test(key) || /_(API_KEY|TOKEN)$/.test(key)) delete env[key];
    }
    const result = await runCommand(process.execPath, [turriInstall().bin, "doctor", "--harness-model", settings.harnessModel, "--coding-model", settings.codingModel], {
      cwd: home,
      env,
      timeoutMs: 3 * 60_000,
    });
    ctx.expect.soft(result.code, `doctor passed with no credentials:\n${tail(result.output)}`).toBe(1);
    ctx.expect.soft(result.output, "doctor marked nothing ✗").toContain("✗");
  });
});
