import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { settings } from "./settings.ts";

/** One run of turri as a test saw it: how it ended and what it cost. */
export interface RunResult {
  command: string;
  exitCode: number | null;
  /** The run report's outcome - completed, incomplete, failed... - or how the process ended when it wrote none. */
  outcome: string;
  /** A happy-path run: one the suite counts towards `E2E_MIN_COMPLETED`. */
  happyPath: boolean;
  costUsd: number;
  seconds: number;
  pulses?: { total: number; landed: number; failed: number };
}

/** What a test found, written to `E2E_RESULTS_DIR` for the summary and the CI artifact. */
export interface TestResult {
  test: string;
  file: string;
  runs: RunResult[];
  costUsd: number;
  /** What the test said beside itself - a run that did not complete, something the model did not do first. */
  notes?: string[];
  /** The project folder, when it was kept. */
  kept?: string;
  state?: string;
}

function fileFor(test: string): string {
  return join(settings.resultsDir, `${test.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").slice(0, 120)}.json`);
}

/** The results of one test, gathered as its runs end and written as it finishes. */
export class TestRecord {
  readonly result: TestResult;

  constructor(test: string, file: string) {
    this.result = { test, file, runs: [], costUsd: 0 };
  }

  run(result: RunResult): void {
    this.result.runs.push(result);
    this.result.costUsd = this.result.runs.reduce((sum, run) => sum + run.costUsd, 0);
  }

  note(text: string): void {
    this.result.notes = [...(this.result.notes ?? []), text];
  }

  write(state: string | undefined, kept: string | undefined): void {
    mkdirSync(settings.resultsDir, { recursive: true });
    writeFileSync(fileFor(this.result.test), `${JSON.stringify({ ...this.result, state, ...(kept !== undefined ? { kept } : {}) }, null, 2)}\n`);
  }
}

/** Every test result written so far. */
export function readResults(): TestResult[] {
  if (!existsSync(settings.resultsDir)) return [];
  return readdirSync(settings.resultsDir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => {
      try {
        return JSON.parse(readFileSync(join(settings.resultsDir, name), "utf8")) as TestResult;
      } catch {
        return undefined;
      }
    })
    .filter((result): result is TestResult => result !== undefined);
}

/** The suite in a table: each test, its runs' outcomes and cost, and the totals. */
export function summary(results: TestResult[]): string {
  const rows = results
    .sort((a, b) => a.test.localeCompare(b.test))
    .map((result) => {
      const outcomes = result.runs.map((run) => `${run.outcome}${run.exitCode !== null ? `(${run.exitCode})` : ""}`).join(", ") || "-";
      const notes = (result.notes ?? []).map((note) => `\n          note: ${note.split("\n")[0]}`).join("");
      return `  ${(result.state ?? "?").padEnd(5)} $${result.costUsd.toFixed(2).padStart(6)}  ${result.test}  [${outcomes}]${notes}${result.kept !== undefined ? `\n          kept: ${result.kept}` : ""}`;
    });
  const total = results.reduce((sum, result) => sum + result.costUsd, 0);
  const happy = results.flatMap((result) => result.runs.filter((run) => run.happyPath));
  const completed = happy.filter((run) => run.outcome === "completed").length;
  return [
    "turri-e2e:",
    ...rows,
    `  total cost $${total.toFixed(2)}; happy-path runs completed: ${completed} of ${happy.length}`,
  ].join("\n");
}

/**
 * What a run cost, from its output - for a command that keeps no ledger (`turri capture`), which prints each agent's
 * cost as it ends: `  survey · 12s · $0.23`.
 * core-gap: capture records no model call in the ledger, so its cost is read from what it prints.
 */
export function costFromOutput(output: string): number {
  let cost = 0;
  for (const match of output.matchAll(/ · \$(\d+(?:\.\d+)?)\s*$/gm)) cost += Number(match[1]);
  return cost;
}
