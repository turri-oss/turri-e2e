import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The suite's own folder. */
export const REPO = dirname(dirname(fileURLToPath(import.meta.url)));

/** The fixtures: small ***plain projects, and the codebase capture reads. */
export const FIXTURES = join(REPO, "fixtures");

function text(name: string, fallback: string): string {
  const value = process.env[name]?.trim();
  return value === undefined || value === "" ? fallback : value;
}

function optional(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value === undefined || value === "" ? undefined : value;
}

function number(name: string, fallback: number): number {
  const value = optional(name);
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`${name} must be a number, not "${value}".`);
  return parsed;
}

function flag(name: string): boolean {
  return /^(1|true|yes|on)$/i.test(optional(name) ?? "");
}

/**
 * Everything the suite takes from its environment. Every run brings its own model access - whatever turri takes: a
 * Bedrock key, or any other provider's - and names the models here; the defaults are Bedrock's cheap pair.
 */
export const settings = {
  /** The planner, and capture's writing tier. */
  harnessModel: text("E2E_HARNESS_MODEL", "amazon-bedrock/global.anthropic.claude-sonnet-5-5:low"),
  /** The agents that write the code - and capture's exploration and analysis tiers, and the gate skills. */
  codingModel: text("E2E_CODING_MODEL", "amazon-bedrock/global.anthropic.claude-haiku-5-5:low"),
  /** turri's `judge-model`: the conformance tests' review and the debugger; turri's own default, the coding model, when unset. */
  judgeModel: optional("E2E_JUDGE_MODEL"),
  /** Whether the code is reviewed once its tests pass - turri's reviewer and arbiter. Off by default: it costs. */
  review: flag("E2E_REVIEW"),
  /** How many runs that call a model go at once, across every test file. The provider's limits and the machine set it. */
  concurrency: Math.max(1, Math.floor(number("E2E_CONCURRENCY", 4))),
  /** A happy-path run that ended incomplete fails its test. Off: it passes as long as turri kept its promises. */
  strict: flag("E2E_STRICT"),
  /** How many times a happy-path regeneration that ended incomplete is run again - turri's own resume - before it is judged. */
  reruns: Math.max(0, Math.floor(number("E2E_RERUNS", 0))),
  /** A test whose runs cost more than this, in US dollars, fails. Unset: cost is reported only. */
  maxCostUsd: optional("E2E_MAX_COST_USD") !== undefined ? number("E2E_MAX_COST_USD", 0) : undefined,
  /** The fewest happy-path runs of the whole suite that must complete, so a harness that never lands anything fails. */
  minCompleted: Math.max(0, Math.floor(number("E2E_MIN_COMPLETED", 1))),
  /** Which tests' project folders are kept: failed (default), all or none. */
  keep: ((value) => (value === "all" || value === "none" ? value : "failed"))(text("E2E_KEEP", "failed")),
  /** Where each test's project folder goes. */
  workDir: resolve(text("E2E_WORK_DIR", join(tmpdir(), "turri-e2e"))),
  /** Where each test writes what it found - outcome, cost, pulses - for the summary. */
  resultsDir: resolve(text("E2E_RESULTS_DIR", join(REPO, "e2e-results"))),
  /** How long a test may take, waiting for a free slot included. */
  timeoutMinutes: number("E2E_TIMEOUT_MINUTES", 90),
};
