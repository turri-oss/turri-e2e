import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { suiteConfig } from "./src/project.ts";
import { readResults, summary } from "./src/results.ts";
import { FIXTURES, settings } from "./src/settings.ts";
import { plainText, turriEnv, turriInstall, turriVersion } from "./src/turri.ts";

function doctor(args: string[], cwd: string): { code: number | null; output: string } {
  const result = spawnSync(process.execPath, [turriInstall().bin, "doctor", ...args], { cwd, env: turriEnv(), encoding: "utf8", timeout: 180_000, input: "" });
  return { code: result.status, output: plainText(`${result.stdout}${result.stderr}`).trim() };
}

/**
 * Before any test spends anything: which turri runs, that it reads its results through the same core it runs on, that
 * each model answers with this machine's credentials, and that the machine has the toolchains each fixture's
 * implementation reqs name - `turri doctor`, stopping the suite on anything it marks ✗.
 */
export default function setup(): () => void {
  const install = turriInstall();
  console.log(`turri-e2e: ${turriVersion().split("\n")[0]}`);
  console.log(`  cli ${install.cliDir}, core ${install.cliCore}${install.source ? " (from its sources)" : ""}`);
  console.log(`  models: harness ${settings.harnessModel}, coding ${settings.codingModel}${settings.judgeModel !== undefined ? `, judge ${settings.judgeModel}` : ""}; review ${settings.review}`);
  console.log(`  ${settings.concurrency} runs at once; projects in ${settings.workDir}; results in ${settings.resultsDir}`);
  if (install.cliCore !== install.suiteCore) {
    throw new Error(`turri runs on the core at ${install.cliCore}, and the suite would read its results with the one at ${install.suiteCore}: link both with \`npm run link\`.`);
  }

  mkdirSync(settings.workDir, { recursive: true });
  rmSync(settings.resultsDir, { recursive: true, force: true });

  if (process.env.E2E_SKIP_DOCTOR !== "1") {
    const scratch = mkdtempSync(join(settings.workDir, "doctor-"));
    try {
      const models = Object.entries(suiteConfig())
        .filter(([key]) => key.endsWith("-model"))
        .flatMap(([key, value]) => [`--${key}`, String(value)]);
      const checked = doctor(models, scratch);
      if (checked.code !== 0) throw new Error(`turri doctor stops the suite - fix what it marks ✗:\n${checked.output}`);
      for (const fixture of readdirSync(FIXTURES)) {
        if (!existsSync(join(FIXTURES, fixture, "config.turri.yaml"))) continue;
        const copy = join(scratch, fixture);
        cpSync(join(FIXTURES, fixture), copy, { recursive: true });
        const toolchains = doctor(["--no-models", "--yes"], copy);
        if (toolchains.code !== 0) throw new Error(`turri doctor in the fixture ${fixture} stops the suite - this machine lacks what it builds with:\n${toolchains.output}`);
      }
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }

  return () => {
    const results = readResults();
    if (results.length === 0) return;
    console.log(`\n${summary(results)}\n`);
    const happy = results.flatMap((result) => result.runs.filter((run) => run.happyPath));
    const completed = happy.filter((run) => run.outcome === "completed").length;
    if (happy.length > 0 && completed < Math.min(settings.minCompleted, happy.length)) {
      throw new Error(
        `Only ${completed} of ${happy.length} happy-path runs completed, fewer than E2E_MIN_COMPLETED (${settings.minCompleted}): ` +
          "turri kept its promises, and landed too little - a harness that never lands anything is broken.",
      );
    }
  };
}
