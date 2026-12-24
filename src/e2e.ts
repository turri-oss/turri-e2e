import { join } from "node:path";
import type { TestContext } from "vitest";
import { Chat, type ChatSession } from "./chat.ts";
import { Terminal, type TerminalSession } from "./terminal.ts";
import { expectPromisesKept, TURRI_WRITES, type Chain, type Outcome, type Promises } from "./invariants.ts";
import { cleanUp, copyProject, newProject, snapshot, type ConfigValue, type Project, type Snapshot } from "./project.ts";
import { drift, ledgerRunOf, regenerated, runEntries, runView, type LedgerEntry, type RunView } from "./read.ts";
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
  /** A run in the chat, not `turri regenerate`: no run report, no export - judged by the ledger and the drift. */
  chat?: ChatSession;
}

/** How a chat is started: more of pi's or turri's options, its environment, the folder it opens in. */
export interface ChatOptions {
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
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

  /**
   * turri's chat, opened in the project and driven over pi's rpc mode, holding a slot until it is left (`endChat`):
   * `turri --mode rpc --no-session`, as a host or an editor runs it.
   */
  async chat(project: Project, options: ChatOptions = {}): Promise<Chat> {
    const n = ++project.runs;
    const release = await takeSlot(this.ctx.signal);
    let running: RunningTurri;
    try {
      running = startTurri(["--mode", "rpc", "--no-session", ...(options.args ?? [])], { ...this.options(project, n, this.extra(options)), protocol: true });
    } catch (error) {
      release();
      throw error;
    }
    this.running.push(running);
    const stop = () => running.killGroup();
    this.ctx.signal.addEventListener("abort", stop, { once: true });
    void running.done.finally(() => {
      this.ctx.signal.removeEventListener("abort", stop);
      release();
    });
    return new Chat(project, running, n, { transcript: join(project.root, `chat-${n}.log`), raw: join(project.root, `chat-${n}.jsonl`) });
  }

  /**
   * Leave a chat (`Chat.quit`), and read back what its session did: its run in the ledger and the pulses of it. Counted
   * for the summary as what its typed commands did - `completed` when `chain` is fully regenerated once it is left - and
   * what it cost: its run's model calls in the ledger, the chat's own turns, and a capture's.
   */
  async endChat(chat: Chat, options: { chain?: Chain; happyPath?: boolean; quitTimeoutMs?: number } = {}): Promise<{ run: RegenerateRun; leftInMs: number; forced: boolean }> {
    const { result, leftInMs, forced } = await chat.quit(options.quitTimeoutMs);
    const project = chat.project;
    const run = chat.ledgerRun();
    const entries = run !== undefined ? runEntries(project.dir, run) : [];
    const ended: RegenerateRun = {
      n: chat.n,
      result,
      report: undefined,
      reportFile: "",
      buildDir: "",
      run,
      view: run !== undefined ? runView(project.dir, run) : undefined,
      entries,
      chat,
    };
    const inLedger = entries.reduce((sum, entry) => sum + (entry.kind === "model.call" ? (entry.usage?.cost ?? 0) : 0), 0);
    const pulses = ended.view?.pulses ?? [];
    const outcome = forced ? "did not leave" : options.chain !== undefined ? (regenerated(drift(project.dir, options.chain.plainFile)) ? "completed" : "incomplete") : result.code === 0 ? "ok" : `exit ${result.code}`;
    this.record.run({
      command: `chat: ${chat.typed.join(" · ")}`,
      exitCode: result.code,
      outcome,
      happyPath: options.happyPath ?? options.chain !== undefined,
      costUsd: inLedger + chat.ownCost() + captureCost(chat, entries),
      seconds: result.ms / 1000,
      pulses: { total: pulses.length, landed: pulses.filter((pulse) => pulse.finished?.landed === true).length, failed: pulses.filter((pulse) => pulse.finished?.status === "failed").length },
    });
    return { run: ended, leftInMs, forced };
  }

  /**
   * `turri` in a terminal of its own (src/terminal.ts), opened in the project, holding a slot until it is left
   * (`endTerminal`). pi keeps its chats' conversations with the project, not in the person's own `~/.pi`.
   */
  async terminal(project: Project, options: ChatOptions = {}): Promise<Terminal> {
    const n = ++project.runs;
    const sessionsDir = join(project.root, `pi-sessions-${n}`);
    const release = await takeSlot(this.ctx.signal);
    let running: RunningTurri;
    try {
      const env = { PI_CODING_AGENT_SESSION_DIR: sessionsDir, PI_IMAGE_PROTOCOL: "none", ...(options.env ?? {}) };
      running = startTurri(options.args ?? [], { ...this.options(project, n, this.extra({ ...options, env })), terminal: true });
    } catch (error) {
      release();
      throw error;
    }
    this.running.push(running);
    const stop = () => running.killGroup();
    this.ctx.signal.addEventListener("abort", stop, { once: true });
    void running.done.finally(() => {
      this.ctx.signal.removeEventListener("abort", stop);
      release();
    });
    const terminal = new Terminal(project, running, n, { transcript: join(project.root, `terminal-${n}.log`), sessionsDir });
    // Whatever the terminal's program left in its own process group - it leads one of its own - goes as the test ends.
    this.ctx.onTestFinished(() => {
      if (terminal.programPid !== undefined) {
        try {
          process.kill(-terminal.programPid, "SIGKILL");
        } catch {
          /* nothing left */
        }
      }
    });
    return terminal;
  }

  /**
   * Leave a terminal's turri (`Terminal.quit`), and read back what each of its chat sessions did - the first, and one
   * turri opened again elsewhere - each as a run of its folder's ledger. Counted for the summary as what was typed,
   * `completed` when `chain` - of the last session's project - is fully regenerated, and what it cost: the sessions'
   * model calls in their ledgers, the chats' own turns, and a capture's.
   */
  async endTerminal(terminal: Terminal, sessions: TerminalSession[], options: { chain?: Chain; happyPath?: boolean } = {}): Promise<{ runs: RegenerateRun[]; forced: boolean }> {
    const { result, forced } = await terminal.quit();
    const runs = sessions.map((session): RegenerateRun => {
      const run = session.ledgerRun();
      return {
        n: terminal.n,
        result,
        report: undefined,
        reportFile: "",
        buildDir: "",
        run,
        view: run !== undefined ? runView(session.dir, run) : undefined,
        entries: run !== undefined ? runEntries(session.dir, run) : [],
        chat: session,
      };
    });
    const entries = runs.flatMap((run) => run.entries);
    const inLedger = entries.reduce((sum, entry) => sum + (entry.kind === "model.call" ? (entry.usage?.cost ?? 0) : 0), 0);
    const pulses = runs.flatMap((run) => run.view?.pulses ?? []);
    const last = sessions.at(-1);
    const outcome = forced ? "did not leave" : options.chain !== undefined && last !== undefined ? (regenerated(drift(last.dir, options.chain.plainFile)) ? "completed" : "incomplete") : result.code === 0 ? "ok" : `exit ${result.code}`;
    let capture = 0;
    for (const match of terminal.text().matchAll(/capture · [^·$]{1,20} · \$(\d+(?:\.\d+)?)/g)) capture = Math.max(capture, Number(match[1]));
    this.record.run({
      command: `terminal: ${terminal.typed.join(" · ")}`,
      exitCode: result.code,
      outcome,
      happyPath: options.happyPath ?? options.chain !== undefined,
      costUsd: inLedger + terminal.ownCost() + (entries.some((entry) => entry.kind === "model.call" && (entry.agent?.role ?? "").startsWith("capture")) ? 0 : capture),
      seconds: result.ms / 1000,
      pulses: { total: pulses.length, landed: pulses.filter((pulse) => pulse.finished?.landed === true).length, failed: pulses.filter((pulse) => pulse.finished?.status === "failed").length },
    });
    return { runs, forced };
  }

  /** A happy-path run that did not complete: a failure under `E2E_STRICT`, otherwise said beside the test. */
  async judge(outcome: Outcome, run: RegenerateRun): Promise<void> {
    if (outcome === "completed") return;
    const result = run.report?.outcome;
    const why = result?.modules?.map((module) => `${module.module}: ${module.state}${module.why !== undefined ? ` - ${module.why}` : ""}`).join("; ") || result?.error || result?.status || "no run report";
    if (settings.strict) this.ctx.expect.soft(outcome, `the run did not complete (E2E_STRICT): ${why}`).toBe("completed");
    else await this.note(`the run did not complete - turri's promises held: ${why}`);
  }

  /**
   * Said beside the test - and kept in its result, for the summary and the CI artifact. Once a soft check has failed, the
   * test is marked failed and vitest takes no more annotations: the note is then kept in the result alone.
   */
  async note(text: string): Promise<void> {
    this.record.note(text);
    if (this.ctx.task.result?.state === "fail") return;
    try {
      await this.ctx.annotate(text, "notice");
    } catch {
      /* the test is over for vitest: kept in its result alone */
    }
  }

  /** Under `E2E_MAX_COST_USD`, what the test's runs cost stays within it. */
  expectWithinBudget(): void {
    if (settings.maxCostUsd === undefined) return;
    this.ctx.expect.soft(this.record.result.costUsd, `the test's runs cost more than E2E_MAX_COST_USD`).toBeLessThanOrEqual(settings.maxCostUsd);
  }
}

/**
 * What a capture run in a chat cost: as its progress lines under /capture say it, the last the most - each says what it
 * spent so far.
 * core-gap: capture records no model call in the ledger, so its cost is read from what it shows - unless it did.
 */
function captureCost(chat: Chat, entries: LedgerEntry[]): number {
  if (entries.some((entry) => entry.kind === "model.call" && (entry.agent?.role ?? "").startsWith("capture"))) return 0;
  let cost = 0;
  for (const text of chat.shown()) for (const match of text.matchAll(/^capture · [^\n]*? · \$(\d+(?:\.\d+)?) · /gm)) cost = Math.max(cost, Number(match[1]));
  return cost;
}

export function useE2E(ctx: TestContext): E2E {
  return new E2E(ctx);
}
