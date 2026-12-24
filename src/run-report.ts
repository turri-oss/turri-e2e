import { existsSync, readFileSync } from "node:fs";

/**
 * The run report `turri regenerate --report` writes (docs/headless.md, schema 2) - the fields the suite reads. turri
 * writes it as the run starts, as each pulse ends and as it exits; each write replaces it whole.
 */
export interface RunReport {
  schema_version: number;
  /** Each role's model as the run was given it, and what each role really ran on: `provider/id:level`. */
  models?: {
    harness?: ModelChoice;
    coding?: ModelChoice;
    judge?: ModelChoice;
    observed?: Record<string, string[]>;
  };
  outcome: {
    /**
     * `refused`: turri refused the run before starting anything - a functional spec named that is not one, a module that
     * does not parse - `error` saying why. `crashed`: turri itself failed.
     */
    status: "completed" | "incomplete" | "failed" | "interrupted" | "refused" | "crashed" | "running";
    exit_code: number | null;
    signal: string | null;
    error: string | null;
    modules: Array<{ module: string; state: string; why?: string }> | null;
  };
  usage: {
    total: Usage;
    in_pulses: Usage;
    outside_pulses: Usage;
  };
  pulses: {
    /** How long after the run started its first code pulse started, and first landed - null before. */
    first_started_seconds?: number | null;
    first_landed_seconds?: number | null;
    counts: { total: number; landed: number; failed: number; stopped: number; rolled_back: number; running: number; not_started: number };
    list: Array<{ id: string; module: string; kind: string; status: string; landed: boolean; failed_for_good: boolean; log_file: string | null; error: string | null; usage?: Partial<Usage> }>;
  };
  functionalities?: {
    total: { specified: number; with_scenarios: number; completed: number; conformance_tested: number };
    modules: Array<{ module: string; specified: number; with_scenarios: number; completed: number; conformance_tested: number; incomplete_func_ids: string[] }>;
    codebases: string[];
  };
  memento_gaps?: Array<{ module: string | null; pulse: number | null; pulse_id: string; landed: boolean; question: string; assumption: string }>;
  /** Reports from before the public memento rename. */
  spec_gaps?: RunReport["memento_gaps"];
  /** Each testing script a pulse failed on that turri repaired, unattended (the core's docs/headless.md). */
  script_repairs?: Array<{ module: string | null; pulse: number | null; pulse_id: string; landed: boolean; files: string[]; what_was_wrong: string; what_changed: string }>;
  build_dir_export?: { exported: boolean; dir: string; module?: string; commit?: string; files?: number; why?: string } | null;
  /** Where the pulses' and agents' logs are kept - null outside debug mode, where none are. */
  logs?: { jobs_dir: string; debug_dir: string; sessions_dir: string } | null;
}

export interface ModelChoice {
  model: string | null;
  thinking: string | null;
}

export interface Usage {
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  cost_usd: number;
  llm_calls: number;
  agent_turns: number;
  provider_retries: number;
  provider_stalls: number;
  turns_stopped: number;
}

export function readRunReport(file: string): RunReport | undefined {
  if (!existsSync(file)) return undefined;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as RunReport;
  } catch {
    return undefined;
  }
}
