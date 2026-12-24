import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { ExpectStatic } from "vitest";
import { runCommand, tail } from "./commands.ts";
import { processesNaming, groupAlive, launchRecords, recordedGroups, waitUntil } from "./processes.ts";
import { changedFiles, configValue, listFiles, snapshot, type Project, type Snapshot } from "./project.ts";
import { committedFiles, drift, everyPulse, lineage, moduleDir, regenerated, uncommitted, type LedgerEntry, type PulseView } from "./read.ts";
import type { RegenerateRun } from "./e2e.ts";
import { fileLabel, missingLabels, scenarioLabel, scenariosOf } from "./scenarios.ts";

/**
 * What turri promises after a regeneration, whatever the model wrote and however the run ended - the suite checks
 * these, never whether the code is good. A bad model day still passes; a broken harness still fails.
 */

/** The module a test regenerates, and its requires chain. */
export interface Chain {
  /** The module's ***plain file, from the project folder. */
  plainFile: string;
  /** Every module of its chain, bottom first: the last is the tip, where the chain is built. */
  modules: string[];
}

export interface Promises {
  /** The project's files outside `plain_modules/` and `.turri/` before the first run. */
  before: Snapshot;
  /** More folders a run may write in - `dist` for a launch. */
  mayWrite?: string[];
  /** Pulses of earlier runs to leave out - a killed run's. */
  ignorePulses?: Set<string>;
  /** The files of `.turri/debug` before the run - a killed run's agents' logs, which it keeps. */
  debugBefore?: string[];
  /** The run is in debug mode (`debug: true`): every pulse's log and its agents' are kept, not cleaned up. */
  debug?: boolean;
  /** What the test made happen, so it is expected rather than a broken promise. */
  expect?: {
    /**
     * What the machine lacks, as the ledger's environment.error: `required` - a missing toolchain the test arranged, which
     * the ledger must say; `allowed` - a stop the docs say is raised so, as a testing script that fails whatever the code.
     */
    environmentError?: "required" | "allowed";
    /** The run was stopped with Ctrl-C: its report may say interrupted. */
    interrupted?: boolean;
    /** The test asked for what turri refuses: its report may say refused - before anything started, saying why. */
    refused?: boolean;
    /** The person halted the module's work with /halt: the ledger says its work loop halted, and that is no broken promise. */
    halted?: boolean;
  };
}

export type Outcome = "completed" | "incomplete";

/** The folders of a project a regeneration may write in: the code and its history, and turri's scratch. */
export const TURRI_WRITES = ["plain_modules", ".turri"];

/** Files of a codebase that are turri's own, not the code. */
const TURRI_FILES = /(^|\/)(\.turri\.json|\.turri-notes\.md|\.turri-base\.json)$/;

function pulseName(pulse: PulseView): string {
  const title = pulse.queued?.title ?? pulse.queued?.summary;
  return `pulse ${pulse.id}${pulse.queued?.module !== undefined ? ` of ${pulse.queued.module}` : ""}${title !== undefined ? ` (${title})` : ""}`;
}

const landed = (pulse: PulseView) => pulse.finished?.landed === true;

/** A ledger's subject - its first line, cut at 200 characters with an ellipsis - and a commit's. */
function sameSubject(ledger: string, commit: string): boolean {
  return commit === ledger || commit.startsWith(ledger.replace(/…$/, ""));
}

function modelCalls(entries: LedgerEntry[], job?: string): number {
  return entries.filter((entry) => entry.kind === "model.call" && (job === undefined || entry.job === job)).length;
}

/**
 * Assert every promise of a regeneration that ended - softly, so a test reports all that broke at once. Says whether
 * the run completed: every module regenerated from its spec as it is.
 */
export async function expectPromisesKept(expect: ExpectStatic, project: Project, run: RegenerateRun, chain: Chain, promises: Promises): Promise<Outcome> {
  const soft = expect.soft;
  const report = run.report;
  const chat = run.chat;
  // A chat writes no run report: what it did is judged by the ledger, and it is done when the chain is fully regenerated.
  const status = chat !== undefined ? (regenerated(drift(project.dir, chain.plainFile)) ? "completed" : "incomplete") : report?.outcome.status;
  const tip = chain.modules.at(-1)!;
  const why = chat !== undefined ? `\n(the chat's transcript: ${chat.transcript})` : `\n(turri's output ends:\n${tail(run.result.output, 25)})`;

  soft(run.result.signal, `turri was ended by ${run.result.signal}${why}`).toBeNull();
  if (chat !== undefined) {
    // A chat left is turri quitting, however its work went.
    soft(run.result.code, `the chat, left, exited ${run.result.code}${why}`).toBe(0);
  } else {
    // The run ended as a run: its report, and an exit code that says the same.
    soft(report, `turri wrote no run report at ${run.reportFile}${why}`).toBeDefined();
    const ends = ["completed", "incomplete", "failed", ...(promises.expect?.interrupted === true ? ["interrupted"] : []), ...(promises.expect?.refused === true ? ["refused"] : [])];
    soft(ends, `the run ended ${status}: ${report?.outcome.error ?? ""}${why}`).toContain(status);
    soft(run.result.code, "turri's exit code is the one its run report gives").toBe(report?.outcome.exit_code);
    soft(run.result.code === 0, `turri exits 0 exactly when every module is complete - it exited ${run.result.code}, the run ${status}`).toBe(status === "completed");
    // Refused is refused before anything started: no pulse, no model call, and why it was refused.
    if (status === "refused") {
      soft(report?.outcome.error ?? "", "the run was refused, and its report does not say why").not.toBe("");
      soft(report?.pulses.counts.total, "the run was refused, and its report counts pulses").toBe(0);
      soft(report?.usage.total.llm_calls, "the run was refused, and its report counts model calls").toBe(0);
    }
  }

  // The ledger tells it - every run that did anything: one with nothing to do, no pulse and no model call, writes no
  // ledger file, as its file is made at its first event.
  const idle = report !== undefined && report.pulses.counts.total === 0 && report.usage.total.llm_calls === 0;
  if (!idle || run.run !== undefined) {
    soft(run.run, `the ledger has no run for turri's pid ${run.result.pid}`).toBeDefined();
    soft(run.view?.ended, `the ledger never recorded the end of run ${run.run}`).toBeDefined();
  }
  // It holds every model call the run made, in the project's ledger: as many as its report counts, costing the same.
  if (report !== undefined && run.run !== undefined) {
    const calls = run.entries.filter((entry) => entry.kind === "model.call");
    soft(calls.length, "the project's ledger does not hold every model call the run report counts").toBe(report.usage.total.llm_calls);
    soft(
      calls.reduce((sum, entry) => sum + (entry.kind === "model.call" ? (entry.usage?.cost ?? 0) : 0), 0),
      "the model calls in the project's ledger do not cost what the run report says",
    ).toBeCloseTo(report.usage.total.cost_usd, 4);
  }
  // The planner runs on the harness model, as the run report says it was given - unless the config gives it its own.
  // A chat's run has no report to say which models it was given: its config does.
  const planner =
    chat !== undefined
      ? [...new Set(run.entries.flatMap((entry) => (entry.kind === "model.call" && entry.agent?.role === "planner" && entry.agent.model !== undefined ? [entry.agent.model] : [])))]
      : (report?.models?.observed?.planner ?? []);
  const harness = chat !== undefined ? configValue(project, "harness-model")?.replace(/:[a-z]+$/, "") : report?.models?.harness?.model;
  if (harness !== undefined && harness !== null && !/^\s+planner:/m.test(configText(project))) {
    soft(planner.map((model) => model.replace(/:[a-z]+$/, "")), `the planner ran on another model than the harness model, ${harness}`).toEqual(planner.map(() => harness));
  }
  const pulses = run.view?.pulses ?? [];
  let failed = 0;
  for (const pulse of pulses) {
    const name = pulseName(pulse);
    soft(pulse.queued, `${name} has no job.queued`).toBeDefined();
    soft(pulse.finished, `${name} was queued and never finished`).toBeDefined();
    if (pulse.finished?.status === "failed") failed += 1;
    if (landed(pulse)) soft(modelCalls(run.entries, pulse.id), `${name} landed with no model call recorded`).toBeGreaterThan(0);
    // Why a pulse that failed, or finished with nothing landed, did is kept whatever the debug setting. A stopped one has
    // none: the person halted it, or the ***plain moved on, and the ledger says which.
    if (pulse.started !== undefined && pulse.finished !== undefined && !landed(pulse) && pulse.finished.status !== "stopped") {
      soft(existsSync(join(project.dir, ".turri", "pulses", `${pulse.id}.md`)), `${name} did not land (${pulse.finished.status}), and .turri/pulses/${pulse.id}.md does not say why`).toBe(true);
    }
    // A pulse's log goes as it ends, outside debug mode - and in debug mode it is kept.
    for (const log of new Set([pulse.started?.logFile, pulse.finished?.logFile].filter((file): file is string => file !== undefined))) {
      if (promises.debug === true) soft(existsSync(resolve(project.dir, log)), `${name}'s log ${log} is gone, in debug mode`).toBe(true);
      else soft(existsSync(resolve(project.dir, log)), `${name}'s log ${log} is left after it ended, outside debug mode`).toBe(false);
    }
  }
  if (pulses.some((pulse) => pulse.started !== undefined)) soft(modelCalls(run.entries), "pulses started, and the ledger recorded no model call").toBeGreaterThan(0);
  if (failed > 0 && chat === undefined) soft(run.result.code, `${failed} pulse${failed === 1 ? "" : "s"} failed, and turri exited 0`).not.toBe(0);
  const environment = run.entries.filter((entry) => entry.kind === "environment.error");
  if (promises.expect?.environmentError === "required") soft(environment.length, `the run lacked what the test took away, and the ledger has no environment.error${why}`).toBeGreaterThan(0);
  else if (promises.expect?.environmentError !== "allowed") soft(environment.map((entry) => (entry.kind === "environment.error" ? `${entry.missing} (needed by ${entry.source})` : "")), "this machine lacks what the run needs - install it").toEqual([]);
  soft(run.entries.filter((entry) => entry.kind === "history.failed").map((entry) => (entry.kind === "history.failed" ? `${entry.subject}: ${entry.said}` : "")), "a commit to a module's history failed").toEqual([]);
  if (status === "completed" && promises.expect?.halted !== true) {
    soft(run.entries.filter((entry) => entry.kind === "loop.halted").map((entry) => (entry.kind === "loop.halted" ? entry.why : "")), "the run completed, and the ledger says its work loop halted").toEqual([]);
  }

  // The run report adds up: its pulses are the ledger's, and its usage is theirs and what ran outside them - each cost
  // rounded to the millionth of a dollar as written, so the sums agree to a few of those.
  if (report !== undefined) {
    const listed = report.pulses.list;
    soft(report.pulses.counts.total, "the run report's pulse count is not its list's length").toBe(listed.length);
    soft(report.pulses.counts.landed, "the run report's landed count is not its list's").toBe(listed.filter((pulse) => pulse.landed).length);
    soft(listed.map((pulse) => pulse.id).sort(), "the run report's pulses are not the ledger's").toEqual(pulses.map((pulse) => pulse.id).sort());
    soft(listed.filter((pulse) => pulse.landed).map((pulse) => pulse.id).sort(), "the pulses the run report says landed are not the ledger's").toEqual(pulses.filter(landed).map((pulse) => pulse.id).sort());
    const usage = report.usage;
    soft(usage.total.cost_usd, "the run's cost is not its pulses' and what ran outside them").toBeCloseTo(usage.in_pulses.cost_usd + usage.outside_pulses.cost_usd, 4);
    soft(usage.total.llm_calls, "the run's model calls are not its pulses' and those outside them").toBe(usage.in_pulses.llm_calls + usage.outside_pulses.llm_calls);
    soft(usage.in_pulses.cost_usd, "the cost in pulses is not the pulses' own added up").toBeCloseTo(listed.reduce((sum, pulse) => sum + (pulse.usage?.cost_usd ?? 0), 0), 4);
    // The time to the first thing to try: there exactly when a code pulse landed.
    const codeLanded = listed.some((pulse) => pulse.kind === "code" && pulse.landed);
    if (codeLanded) soft(report.pulses.first_landed_seconds, "a code pulse landed, and the run report's first_landed_seconds is null").not.toBeNull();
    else soft(report.pulses.first_landed_seconds ?? null, "no code pulse landed, and the run report's first_landed_seconds is set").toBeNull();
    // Each gap in the ***plain an agent met is one of the run's pulses', landed as its pulse did.
    const byId = new Map(listed.map((pulse) => [pulse.id, pulse]));
    for (const gap of report.memento_gaps ?? report.spec_gaps ?? []) {
      const pulse = byId.get(gap.pulse_id);
      soft(pulse, `the memento gap "${gap.question}" names pulse ${gap.pulse_id}, which is not one of the run's`).toBeDefined();
      if (pulse !== undefined) soft(gap.landed, `the memento gap "${gap.question}" says its pulse ${gap.pulse_id} ${gap.landed ? "landed" : "did not land"}`).toBe(pulse.landed);
    }
    // The logs it points at are kept in debug mode alone.
    if (promises.debug === true) {
      soft(report.logs, "in debug mode, the run report does not say where the logs are").toBeTruthy();
      if (listed.length > 0) soft(listed.some((pulse) => pulse.log_file !== null && existsSync(resolve(project.dir, pulse.log_file))), "in debug mode, no pulse of the run report names a log that is there").toBe(true);
    } else {
      soft(report.logs ?? null, "outside debug mode, the run report points at logs").toBeNull();
      soft(listed.filter((pulse) => pulse.log_file !== null).map((pulse) => `${pulse.id}: ${pulse.log_file}`), "outside debug mode, the run report names pulse logs").toEqual([]);
    }
  }

  // History adds up: every pulse that landed is a commit in its module's history; no pulse that did not land left one;
  // and code, tests and records agree with the last commit.
  const all = [...everyPulse(project.dir).values()].filter((pulse) => pulse.finished !== undefined && !promises.ignorePulses?.has(pulse.id));
  for (const module of chain.modules) {
    const commits = lineage(project.dir, module);
    soft(uncommitted(project.dir, module), `plain_modules/${module} has changes its history never committed`).toEqual([]);
    const committed = (pulse: PulseView) =>
      pulse.history.filter((entry) => entry.kind === "history.committed" && entry.module === module).map((entry) => (entry.kind === "history.committed" ? entry.subject : ""));
    const landedSubjects = new Set(all.filter(landed).flatMap(committed));
    for (const pulse of all) {
      for (const subject of committed(pulse)) {
        if (landed(pulse)) {
          soft(commits.some((commit) => sameSubject(subject, commit.subject)), `${pulseName(pulse)} landed, and its commit "${subject}" is not in ${module}'s history`).toBe(true);
        } else if (!landedSubjects.has(subject)) {
          soft(commits.some((commit) => sameSubject(subject, commit.subject)), `${pulseName(pulse)} did not land, and its commit "${subject}" is still in ${module}'s history`).toBe(false);
        }
      }
    }
  }

  // Cleaned up: nothing left running, no launch recorded, the pulses' scratch gone.
  // A chat's session is pi's process, a child of the turri started: it records the groups it starts under its own pid.
  await expectNothingRunning(expect, project, chat?.sessionPid() ?? run.result.pid, chat?.processGroup() ?? run.result.pid);
  if (promises.debug === true) {
    // In debug mode every agent's whole log is kept.
    if (pulses.some((pulse) => pulse.started !== undefined)) soft(listFiles(join(project.dir, ".turri", "debug")).length, "pulses started in debug mode, and .turri/debug holds no agent's log").toBeGreaterThan(0);
  } else {
    for (const module of chain.modules) {
      soft(existsSync(join(project.dir, "plain_modules", ".turri", "tmp", module)), `plain_modules/.turri/tmp/${module} is left, outside debug mode`).toBe(false);
    }
    // Its agents' debug logs go as each pulse ends - the folder may stay, empty. A killed run's are its own, kept.
    soft(
      listFiles(join(project.dir, ".turri", "debug")).filter((file) => !promises.debugBefore?.includes(file)),
      "agents' debug logs are left in .turri/debug, outside debug mode",
    ).toEqual([]);
  }

  // Nothing escaped: outside plain_modules/ and .turri/, every file is as it was.
  soft(changedFiles(promises.before, snapshot(project.dir, [...TURRI_WRITES, ...(promises.mayWrite ?? [])])), "files outside plain_modules/ and .turri/ changed").toEqual([]);

  // What landed passes turri's own test gate again: the project's unit testing script, run on the code.
  const codeDir = join(moduleDir(project.dir, tip), "code");
  const anyLanded = all.some(landed);
  if (anyLanded) await expectScriptPasses(expect, project, "unittests-script", [codeDir], `the unit tests of ${tip}`, chain);

  if (status === "completed") {
    const reports = drift(project.dir, chain.plainFile);
    soft(regenerated(reports), `the run completed, and the drift is not nil: ${JSON.stringify(reports, null, 1).slice(0, 2000)}`).toBe(true);
    soft(listFiles(codeDir, (path) => path === ".venv" || path === "node_modules").filter((file) => !TURRI_FILES.test(file)).length, `the run completed, and ${tip} has no code`).toBeGreaterThan(0);
    if (chat === undefined) {
      soft(report?.build_dir_export?.exported, `the run completed, and its code was not exported to ${run.buildDir}: ${report?.build_dir_export?.why ?? ""}`).toBe(true);
      soft(report?.functionalities, "the run completed, and its report counts no functional specs").toBeTruthy();
    }
    // Every functional spec of every module is completed: landed, and held by the delivered codebase's record as it is now.
    const functionalities = report?.functionalities;
    for (const counted of functionalities?.modules ?? []) {
      soft(counted.incomplete_func_ids, `the run completed, and the report says functional specs of ${counted.module} are not`).toEqual([]);
      soft(counted.completed, `the run completed, and the report says ${counted.completed} of ${counted.module}'s ${counted.specified} functional specs are`).toBe(counted.specified);
    }
  }
  expectExport(expect, project, run, tip);
  return status === "completed" ? "completed" : "incomplete";
}

/**
 * What a run exported to `--build-dir` is what landed, and only that: the tip's last commit of its code, turri's own
 * files left out. `said`: its report must say how the export went, as it exports however a run ends - and one it says
 * was not made had nothing to export.
 */
export function expectExport(expect: ExpectStatic, project: Project, run: RegenerateRun, tip: string, options: { said?: boolean } = {}): void {
  const soft = expect.soft;
  const exported = run.report?.build_dir_export ?? undefined;
  const code = committedFiles(project.dir, tip, "code").filter((file) => !TURRI_FILES.test(file));
  if (exported?.exported === true) soft(listFiles(run.buildDir), `the export in ${run.buildDir} is not the last commit of ${tip}'s code, without turri's own files`).toEqual(code);
  if (options.said !== true) return;
  soft(exported, `the run ended, and its report says nothing of the export to ${run.buildDir} - made however a run ends`).toBeDefined();
  if (exported?.exported === false) soft(code, `nothing was exported to ${run.buildDir} (${exported.why ?? "no reason given"}), and ${tip}'s last commit holds code`).toEqual([]);
}

/**
 * A turri that exited left nothing running: no process group it recorded, nothing in its own group, no process started
 * in the project, no launch recorded as running. `group`: the process group the test started it in, when the turri that
 * records its groups is a child in it - a chat's session. Each given a few seconds - the watcher beside a turri polls.
 * core-gap: the groups' records and the launches' are read from where the docs say they are kept.
 */
export async function expectNothingRunning(expect: ExpectStatic, project: Project, turriPid: number, group = turriPid): Promise<void> {
  const soft = expect.soft;
  await waitUntil(() => recordedGroups(turriPid) === undefined, { timeoutMs: 10_000 });
  soft((recordedGroups(turriPid) ?? []).filter(groupAlive), `process groups turri ${turriPid} recorded still run after it exited`).toEqual([]);
  await waitUntil(() => !groupAlive(group), { timeoutMs: 10_000 });
  soft(groupAlive(group), `something is left in turri's own process group ${group}`).toBe(false);
  await waitUntil(() => processesNaming(project.dir).length === 0, { timeoutMs: 10_000 });
  soft(processesNaming(project.dir), "processes started in the project still run").toEqual([]);
  soft(launchRecords(project.dir), "launches recorded as running in .turri/launch/running/").toEqual([]);
}

/** The project's config as written: config.turri.yaml, else the old config.yaml - empty when it has neither. */
function configText(project: Project): string {
  for (const file of ["config.turri.yaml", "config.yaml"]) {
    const path = join(project.dir, file);
    if (existsSync(path)) return readFileSync(path, "utf8");
  }
  return "";
}

/** The names turri runs a testing script by (the core's test-scripts.ts). */
const SCRIPT_NAMES = { "unittests-script": /^run_unit_?tests[^/]*\.sh$/i, "conformance-tests-script": /^run_conformance_?tests[^/]*\.sh$/i };

/**
 * A testing script no config names, found as turri finds it: the one so named in the project's folder, else the one in
 * test_scripts/ - by its path from the project. Two in one place are never guessed between.
 */
function foundScript(project: Project, key: keyof typeof SCRIPT_NAMES): string | undefined {
  for (const folder of [".", "test_scripts"]) {
    const dir = join(project.dir, folder);
    if (!existsSync(dir)) continue;
    const found = readdirSync(dir).filter((name) => SCRIPT_NAMES[key].test(name));
    if (found.length === 1) return folder === "." ? found[0] : `${folder}/${found[0]}`;
    if (found.length > 1) return undefined;
  }
  return undefined;
}

/** Run one of the project's testing scripts, as turri finds it - named in its config, else by its name - and expect it to pass. */
export async function expectScriptPasses(expect: ExpectStatic, project: Project, key: "unittests-script" | "conformance-tests-script", args: string[], what: string, chain?: Chain): Promise<void> {
  // The module's own config file first - or that of a module it requires - then config.turri.yaml, as turri reads them.
  // A project with no config.turri.yaml has its settings in the old config.yaml, read as long as it has none.
  const file = existsSync(join(project.dir, "config.turri.yaml")) ? "config.turri.yaml" : "config.yaml";
  const own = [...(chain?.modules ?? [])].reverse().map((module) => configValue(project, key, `config.turri.${module}.yaml`)).find((value) => value !== undefined);
  const script = own ?? configValue(project, key, file) ?? foundScript(project, key);
  expect.soft(script, `${file} names no ${key}, and there is no one such script in the project or test_scripts/`).toBeDefined();
  if (script === undefined) return;
  const result = await runCommand("bash", [script, ...args], { cwd: project.dir, log: join(project.root, `${key}-rerun.log`) });
  expect.soft(result.code, `${what} do not pass again (${script} exited ${result.code ?? result.signal}):\n${tail(result.output)}`).toBe(0);
}

/**
 * Conformance on, and the run completed: the tests record is there, every scenario is carried out by a test labelled
 * with its scenario-id, and the conformance testing script passes on the code.
 */
export async function expectConformanceTested(expect: ExpectStatic, project: Project, chain: Chain): Promise<void> {
  const tip = chain.modules.at(-1)!;
  const testsDir = join(moduleDir(project.dir, tip), "tests");
  expect.soft(existsSync(join(testsDir, ".turri.json")), `plain_modules/${tip}/tests/.turri.json is not there`).toBe(true);
  const testDir = configValue(project, "test-dir") ?? "tests";
  const scenarios = chain.modules.flatMap((module) => scenariosOf(project.dir, module, testDir));
  expect.soft(scenarios.length, "the fixture has no scenarios to check").toBeGreaterThan(0);
  const labels = [...new Set([...scenarios.map(scenarioLabel), ...scenarios.map((scenario) => fileLabel(scenario.module, scenario.funcId))])];
  expect.soft(missingLabels(testsDir, labels), "scenarios with no test labelled as carrying them out").toEqual([]);
  await expectScriptPasses(expect, project, "conformance-tests-script", [join(moduleDir(project.dir, tip), "code"), testsDir], `the conformance tests of ${tip}`, chain);
}
