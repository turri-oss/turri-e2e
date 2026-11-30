import { join } from "node:path";
import type { TestContext } from "vitest";
import { expectPromisesKept, TURRI_WRITES, type Chain, type Outcome, type Promises } from "./invariants.ts";
import { cleanUp, copyProject, newProject, snapshot, type ConfigValue, type Project, type Snapshot } from "./project.ts";
import { ledgerRunOf, runEntries, runView, type LedgerEntry, type RunView } from "./read.ts";
import { costFromOutput, TestRecord } from "./results.ts";
import { readRunReport, type RunReport } from "./run-report.ts";
import { settings } from "./settings.ts";
import { takeSlot } from "./slots.ts";
import { startTurri, turri, type RunningTurri, type StartOptions, type TurriResult } from "./turri.ts";

/** A `turri regenerate` that ended, with everything it left to read. */
export interface RegenerateRun {
  /** Its number in the project: its log is `turri-<n>.log`, its report `report-<n>.json`. */
  n: number;
  result: TurriResult;
  report: RunReport | undefined;
  reportFile: string;
  buildDir: string;
  /** Its run in the ledger, and the run's pulses. */
  run: string | undefined;
  view: RunView | undefined;
  entries: LedgerEntry[];
}

/** A `turri regenerate` under way, holding its slot until it ends. */
export interface RegenerateUnderWay {
  running: RunningTurri;
  ended: Promise<RegenerateRun>;
  /** Where its run report is written, as it starts, as each pulse ends and as it exits. */
  reportFile: string;
}

/** How a run of turri is counted in the summary. */
export interface RunOptions {
  /** Counted towards `E2E_MIN_COMPLETED`: a run expected, on a good day, to complete. Default true. */
  happyPath?: boolean;
  /** `--start-over`, as a headless run is usually given. Default true. */
  startOver?: boolean;
  /** More of turri's environment - `TURRI_COMMAND_TIMEOUT`, say. */
  env?: Record<string, string>;
  /** The folder turri is started in, when it is not the project's - the folder above it, say. */
  cwd?: string;
}

/**
 * What a test uses to run turri: its own copies of fixtures, a slot for every run that calls a model, every run's log
 * and report kept with the project, and - as the test finishes, however it ends - nothing of turri's left running, the
 * project folder kept when it failed, and its result written for the summary.
 */
export class E2E {
  readonly ctx: TestContext;
  readonly record: TestRecord;
  readonly projects: Project[] = [];
  readonly running: RunningTurri[] = [];

  constructor(ctx: TestContext) {
    this.ctx = ctx;
    this.record = new TestRecord(ctx.task.name, ctx.task.file?.name ?? "");
    ctx.onTestFinished((finished) => {
      for (const turriRun of this.running) turriRun.killGroup();
      const state = finished.task.result?.state;
      const failed = state === "fail";
      const kept = this.projects.map((project) => cleanUp(project, failed)).filter((dir): dir is string => dir !== undefined);
      this.record.write(state, kept.length > 0 ? kept.join(", ") : undefined);
      if (failed && kept.length > 0) console.log(`${finished.task.name}: kept ${kept.join(", ")}`);
    });
  }

  /** A copy of a fixture of the test's own, the suite's models in its config.turri.yaml. */
  project(fixture: string, config: Record<string, ConfigValue> = {}): Project {
    const project = newProject(fixture, config);
    this.projects.push(project);
    return project;
  }

  /** A copy of another of the test's projects as it is now - its code, history and records with it. */
  copy(from: Project, label?: string): Project {
    const project = copyProject(from, label);
    this.projects.push(project);
    return project;
  }

  /** The project's files outside what turri may write, for "nothing escaped". */
  snapshot(project: Project, mayWrite: string[] = []): Snapshot {
    return snapshot(project.dir, [...TURRI_WRITES, ...mayWrite]);
  }

  private options(project: Project, n: number, extra: Partial<StartOptions> = {}): StartOptions {
    return { cwd: project.dir, log: join(project.root, `turri-${n}.log`), ...extra };
  }

  /** What a run's options add to how turri is started: its environment, and the folder it starts in. */
  private extra(options: { env?: Record<string, string>; cwd?: string; input?: string }): Partial<StartOptions> {
    return {
      ...(options.env !== undefined ? { env: options.env } : {}),
      ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
      ...(options.input !== undefined ? { input: options.input } : {}),
    };
  }

  /**
   * A run that is not a regeneration, for the summary: how it ended, and what its model calls cost as the ledger of the
   * project it ran in recorded them - or, for a command that keeps none, as it printed them.
   */
  private recordRun(project: Project, args: string[], result: TurriResult, happyPath: boolean): void {
    const run = ledgerRunOf(project.dir, result.pid);
    const cost =
      run === undefined
        ? costFromOutput(result.output)
        : runEntries(project.dir, run).reduce((sum, entry) => sum + (entry.kind === "model.call" ? (entry.usage?.cost ?? 0) : 0), 0);
    const outcome = result.signal !== null ? `killed (${result.signal})` : result.code === 0 ? (happyPath ? "completed" : "ok") : `exit ${result.code}`;
    this.record.run({ command: args.join(" "), exitCode: result.code, outcome, happyPath, costUsd: cost, seconds: result.ms / 1000 });
  }

  /** Any turri command. A `heavy` one - it calls a model - waits for a slot, and its cost is counted. */
  async turri(project: Project, args: string[], options: { heavy?: boolean; input?: string; happyPath?: boolean; env?: Record<string, string>; cwd?: string } = {}): Promise<TurriResult> {
    const n = ++project.runs;
    const go = () => turri(args, { ...this.options(project, n, this.extra(options)), signal: this.ctx.signal });
    if (!options.heavy) return go();
    const release = await takeSlot(this.ctx.signal);
    try {
      const result = await go();
      this.recordRun(project, args, result, options.happyPath ?? false);
      return result;
    } finally {
      release();
    }
  }

  /** A turri command started, holding a slot until it ends: to watch, signal or kill it while it runs. */
  async start(project: Project, args: string[], options: { happyPath?: boolean; env?: Record<string, string>; cwd?: string } = {}): Promise<{ running: RunningTurri; ended: Promise<TurriResult> }> {
    const n = ++project.runs;
    const release = await takeSlot(this.ctx.signal);
    let running: RunningTurri;
    try {
      running = startTurri(args, this.options(project, n, this.extra(options)));
    } catch (error) {
      release();
      throw error;
    }
    this.running.push(running);
    const stop = () => running.killGroup();
    this.ctx.signal.addEventListener("abort", stop, { once: true });
    const ended = running.done
      .then((result) => {
        this.recordRun(project, args, result, options.happyPath ?? false);
        return result;
      })
      .finally(() => {
        this.ctx.signal.removeEventListener("abort", stop);
        release();
      });
    return { running, ended };
  }

  /** `turri regenerate` started, with its report and build folder beside the project. */
  async startRegenerate(project: Project, args: string[], options: RunOptions = {}): Promise<RegenerateUnderWay> {
    const n = ++project.runs;
    const reportFile = join(project.root, `report-${n}.json`);
    const buildDir = join(project.root, `build-${n}`);
    const release = await takeSlot(this.ctx.signal);
    let running: RunningTurri;
    try {
      // No terminal to ask: a codebase to start over is started over, as a headless run must - unless the test asks not.
      const flags = [...(options.startOver === false ? [] : ["--start-over"]), "--report", reportFile, "--build-dir", buildDir];
      running = startTurri(["regenerate", ...args, ...flags], this.options(project, n, this.extra(options)));
    } catch (error) {
      release();
      throw error;
    }
    this.running.push(running);
    const stop = () => running.killGroup();
    this.ctx.signal.addEventListener("abort", stop, { once: true });
    const ended = running.done
      .then((result) => {
        const report = readRunReport(reportFile);
        const run = ledgerRunOf(project.dir, result.pid);
        const ended: RegenerateRun = {
          n,
          result,
          report,
          reportFile,
          buildDir,
          run,
          view: run !== undefined ? runView(project.dir, run) : undefined,
          entries: run !== undefined ? runEntries(project.dir, run) : [],
        };
        this.record.run({
          command: `regenerate ${args.join(" ")}`,
          exitCode: result.code,
          outcome: report?.outcome.status ?? (result.signal !== null ? `killed (${result.signal})` : "no report"),
          happyPath: options.happyPath ?? true,
          costUsd: report?.usage.total.cost_usd ?? 0,
          seconds: result.ms / 1000,
          ...(report !== undefined ? { pulses: { total: report.pulses.counts.total, landed: report.pulses.counts.landed, failed: report.pulses.counts.failed } } : {}),
        });
        return ended;
      })
      .finally(() => {
        this.ctx.signal.removeEventListener("abort", stop);
        release();
      });
    return { running, ended, reportFile };
  }

  /** `turri regenerate`, run to its end. */
  async regenerate(project: Project, args: string[], options: RunOptions = {}): Promise<RegenerateRun> {
    return (await this.startRegenerate(project, args, options)).ended;
  }

  /**
   * A happy-path regeneration: run, and every promise checked; run again - turri's own resume - while it ended
   * incomplete and `E2E_RERUNS` allows, each run checked the same; then, under `E2E_STRICT`, it must have completed.
   */
  async regenerateAndCheck(project: Project, args: string[], chain: Chain, promises: Promises, options: RunOptions = {}): Promise<{ outcome: Outcome; runs: RegenerateRun[] }> {
    const runs: RegenerateRun[] = [];
    for (let attempt = 0; ; attempt++) {
      const run = await this.regenerate(project, args, options);
      runs.push(run);
      const outcome = await expectPromisesKept(this.ctx.expect, project, run, chain, promises);
      if (outcome === "completed" || attempt >= settings.reruns) {
        await this.judge(outcome, run);
        return { outcome, runs };
      }
    }
  }

  /** A happy-path run that did not complete: a failure under `E2E_STRICT`, otherwise said beside the test. */
  async judge(outcome: Outcome, run: RegenerateRun): Promise<void> {
    if (outcome === "completed") return;
    const why = run.report?.outcome.modules.map((module) => `${module.module}: ${module.state}${module.why !== undefined ? ` - ${module.why}` : ""}`).join("; ") ?? "no run report";
    if (settings.strict) this.ctx.expect.soft(outcome, `the run did not complete (E2E_STRICT): ${why}`).toBe("completed");
    else await this.ctx.annotate(`the run did not complete - turri's promises held: ${why}`, "notice");
  }

  /** Under `E2E_MAX_COST_USD`, what the test's runs cost stays within it. */
  expectWithinBudget(): void {
    if (settings.maxCostUsd === undefined) return;
    this.ctx.expect.soft(this.record.result.costUsd, `the test's runs cost more than E2E_MAX_COST_USD`).toBeLessThanOrEqual(settings.maxCostUsd);
  }
}

export function useE2E(ctx: TestContext): E2E {
  return new E2E(ctx);
}
