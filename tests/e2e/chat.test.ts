import { existsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { describe, test, type ExpectStatic } from "vitest";
import type { Chat } from "../../src/chat.ts";
import { useE2E, type RegenerateRun } from "../../src/e2e.ts";
import { expectConformanceTested, expectNothingRunning, expectPromisesKept, type Chain } from "../../src/invariants.ts";
import { waitUntil } from "../../src/processes.ts";
import { changedFiles, listFiles, snapshot, writeFile, type Project } from "../../src/project.ts";
import { chainOf, uncommitted } from "../../src/read.ts";
import { KEYS } from "../../src/terminal.ts";
import { CODEBASE, capturedScenarios, captureDone, captureProject, capturedTips, chatCaptureEnd, expectCaptureKept, TALLY } from "./shared.ts";

/**
 * turri's chat - the conversation a person has with `turri` - driven over pi's rpc mode, as a host or an editor drives
 * it (src/chat.ts): what is typed goes in as it would from the keyboard, slash commands and messages alike, and what
 * turri shows, says and asks comes back as events. The chat's work runs in the background, as in the terminal, so each
 * test waits for its pulses to end and the chat to fall quiet, then leaves the chat and checks the same promises a
 * `turri regenerate` keeps - judged by the ledger and the drift, as a chat writes no run report.
 */

/** How long a chat's work may take before the test stops waiting for it. */
const WORK_MINUTES = 40;

/** Each pulse that ended was told to the chat - with how it ended - and the pulses were the chat's: queued from it. */
function expectToldInChat(expect: ExpectStatic, chat: Chat, run: RegenerateRun): void {
  const told = chat.pulsesTold();
  for (const pulse of (run.view?.pulses ?? []).filter((each) => each.finished !== undefined)) {
    expect.soft(told.get(pulse.id), `pulse ${pulse.id} ended ${pulse.finished?.status}, and the chat was not told so`).toBe(pulse.finished?.status);
  }
  const opened = run.entries.filter((entry) => entry.kind === "chat.opened");
  expect.soft(opened.length, "the ledger does not record the one chat opened").toBe(1);
  const id = (opened[0] as { chat?: string } | undefined)?.chat;
  const queued = run.entries.filter((entry) => entry.kind === "job.queued");
  expect.soft(queued.map((entry) => (entry as { chat?: string }).chat), "the ledger does not say the pulses were asked for in the chat").toEqual(queued.map(() => id));
  expect.soft(chat.asked.map((asked) => `${asked.method}: ${asked.title ?? ""}`), "the chat asked the person something nobody expected").toEqual([]);
}

/**
 * A pulse of the chat's under way, once its agent has changed tally's codebase - so stopping it leaves something to
 * roll back - or, failing that within ten minutes, once it is under way at all. Undefined when none is.
 */
async function midPulse(chat: Chat, project: Project): Promise<string | undefined> {
  await waitUntil(() => chat.exited || chat.pulseUnderWay() !== undefined, { timeoutMs: 20 * 60_000, everyMs: 500 });
  await waitUntil(() => chat.exited || chat.pulseUnderWay() === undefined || uncommitted(project.dir, "tally").length > 0, { timeoutMs: 10 * 60_000, everyMs: 500 });
  return chat.pulseUnderWay();
}

/** A slash command handled at once, its work left to the background, so the chat stays free. */
function expectHandledAtOnce(expect: ExpectStatic, typed: string, response: { success: boolean; disposition?: string; error?: string; ms: number }): void {
  expect.soft(response.success, `${typed} was refused: ${response.error ?? ""}`).toBe(true);
  expect.soft(response.disposition, `${typed} was not handled as turri's command`).toBe("handled");
  expect.soft(response.ms, `${typed} kept the chat this many milliseconds before it was free again`).toBeLessThan(15_000);
}

describe("the chat", () => {
  test.concurrent("/regenerate in the chat builds the module in the background, tells the chat each pulse's end, and keeps every promise", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli");
    const before = e2e.snapshot(project);
    const chat = await e2e.chat(project);
    expectHandledAtOnce(ctx.expect, "/regenerate tally.plain", await chat.prompt("/regenerate tally.plain"));
    // What it starts is said at once, under the command - before the planner, an agent, has planned anything.
    ctx.expect.soft(chat.shown().some((text) => /Planning tally/.test(text)), "the chat was not shown that planning had started").toBe(true);

    await chat.workDone({ timeoutMs: WORK_MINUTES * 60_000, signal: ctx.signal });
    const { run } = await e2e.endChat(chat, { chain: TALLY });
    const outcome = await expectPromisesKept(ctx.expect, project, run, TALLY, { before });
    expectToldInChat(ctx.expect, chat, run);
    await e2e.judge(outcome, run);
    e2e.expectWithinBudget();
  });

  test.concurrent("asked in words, the chat regenerates the module with its regenerate tool, never turri's command line", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli");
    const before = e2e.snapshot(project);
    const chat = await e2e.chat(project);
    // A question the chat puts first - shall I? which module? - is answered as a person who asked would: yes, the first.
    chat.answer = (asked) => (asked.method === "confirm" ? { confirmed: true } : asked.method === "select" && asked.options?.[0] !== undefined ? { value: asked.options[0] } : { cancelled: true });
    const typed = await chat.prompt("Regenerate the tally module from its ***plain.");
    ctx.expect.soft(typed.success, `the message was refused: ${typed.error ?? ""}`).toBe(true);

    await chat.workDone({ timeoutMs: WORK_MINUTES * 60_000, signal: ctx.signal });
    const { run } = await e2e.endChat(chat, { chain: TALLY });
    const outcome = await expectPromisesKept(ctx.expect, project, run, TALLY, { before });
    const tools = chat.toolCalls();
    ctx.expect.soft(tools.map((tool) => tool.name), "asked to regenerate tally, the chat never called its regenerate tool").toContain("regenerate");
    // Its own command line through its shell would be a headless run outside the chat's work loop and /halt.
    const headless = tools.filter((tool) => tool.name === "bash" && /\bturri\s+(regenerate|conform|capture|launch)\b/.test(String(tool.args.command ?? "")));
    ctx.expect.soft(headless.map((tool) => String(tool.args.command)), "the chat ran turri's command line through its shell").toEqual([]);
    expectToldInChat(ctx.expect, chat, run);
    await e2e.judge(outcome, run);
    e2e.expectWithinBudget();
  });

  test.concurrent("/capture in the chat writes plain/, and /regenerate in a chat opened there builds it", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = captureProject(e2e);
    const before = { codebase: snapshot(join(project.dir, CODEBASE), ["plain"]), project: snapshot(project.dir, [CODEBASE, ".turri"]) };

    // The chat's own agent captures it, in its turn; done once submit_capture takes it, and the agent then tells the
    // person its summary. A bare word is what to capture, in /capture: the codebase is written as a path.
    const capturing = await e2e.chat(project);
    expectHandledAtOnce(ctx.expect, `/capture ./${CODEBASE}`, await capturing.prompt(`/capture ./${CODEBASE}`));
    await waitUntil(() => captureDone(project) || capturing.quietFor > 5 * 60_000, { timeoutMs: 60 * 60_000, everyMs: 2000, signal: ctx.signal });
    await capturing.settled({ timeoutMs: 10 * 60_000, quietMs: 10_000 });
    const end = chatCaptureEnd(capturing, project);
    const finished = end.finished;
    const { run: captured } = await e2e.endChat(capturing, { happyPath: true });
    await expectCaptureKept(ctx.expect, e2e, project, captured.result, before, end);
    if (!finished) return;
    ctx.expect.soft(capturing.said().join("\n"), "the chat did not tell the person the capture's report").not.toEqual("");

    // plain/ is a project of its own: a chat opened there - as `cd plain && turri` opens one - builds it with /regenerate.
    const plain: Project = { fixture: project.fixture, root: project.root, dir: join(project.dir, CODEBASE, "plain"), runs: project.runs };
    const tips = capturedTips(plain.dir);
    ctx.expect.soft(tips.length, `the capture wrote no one module to regenerate: ${tips.join(", ")}`).toBe(1);
    const tip = tips[0];
    if (tip === undefined) return;
    const chain: Chain = { plainFile: tip, modules: chainOf(plain.dir, tip) };
    const beforePlain = e2e.snapshot(plain);
    const building = await e2e.chat(plain);
    // With no module named, /regenerate takes the one config.turri.yaml names, else asks which: the top of the chain.
    building.answer = (asked) => {
      const option = asked.options?.find((each) => each.replace(/^.*\//, "") === tip);
      return asked.method === "select" && option !== undefined ? { value: option } : { cancelled: true };
    };
    expectHandledAtOnce(ctx.expect, "/regenerate", await building.prompt("/regenerate"));
    await building.workDone({ timeoutMs: WORK_MINUTES * 60_000, signal: ctx.signal });
    const { run } = await e2e.endChat(building, { chain });
    const outcome = await expectPromisesKept(ctx.expect, plain, run, chain, { before: beforePlain });
    ctx.expect.soft((run.view?.pulses ?? []).length, "/regenerate in the captured project started no pulse").toBeGreaterThan(0);
    if (outcome === "completed" && capturedScenarios(plain.dir)) await expectConformanceTested(ctx.expect, plain, chain);
    await e2e.judge(outcome, run);
    e2e.expectWithinBudget();
  });

  test.concurrent("leaving the chat while a pulse runs stops it at once, leaves nothing running, and the next run finishes", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli");
    const before = e2e.snapshot(project);
    const chat = await e2e.chat(project);
    await chat.prompt("/regenerate tally.plain");
    const pulse = await midPulse(chat, project);
    if (pulse === undefined) {
      await e2e.note("no pulse was under way to leave the chat in");
      await e2e.endChat(chat, { happyPath: false });
      return;
    }

    const { run, leftInMs, forced } = await e2e.endChat(chat, { happyPath: false });
    const left = uncommitted(project.dir, "tally");
    ctx.expect.soft(forced, "the chat, left mid-pulse, did not exit within 2 minutes").toBe(false);
    ctx.expect.soft(leftInMs / 1000, "the chat, left mid-pulse, took this many seconds to exit").toBeLessThan(60);
    ctx.expect.soft(run.result.code, "the chat, left mid-pulse, did not exit 0").toBe(0);
    ctx.expect.soft((run.view?.pulses ?? []).filter((each) => each.finished?.landed === true).map((each) => each.id), "a pulse landed after the chat was left").toEqual([]);
    await expectNothingRunning(ctx.expect, project, chat.sessionPid() ?? run.result.pid, run.result.pid);
    const finished = run.view?.pulses.find((each) => each.id === pulse)?.finished;
    await e2e.note(
      `the pulse the chat was left in: ${finished === undefined ? "never recorded as ended" : `ended ${finished.status}`}; ${left.length === 0 ? "its changes rolled back" : `${left.length} changed files left in tally's codebase, for the next run to sweep`}`,
    );

    // What it left is undone by the next run, which keeps every promise.
    const debugBefore = listFiles(join(project.dir, ".turri", "debug"));
    const next = await e2e.regenerate(project, ["tally.plain"]);
    const outcome = await expectPromisesKept(ctx.expect, project, next, TALLY, { before, ignorePulses: new Set((run.view?.pulses ?? []).map((each) => each.id)), debugBefore });
    await e2e.judge(outcome, next);
  });

  test.concurrent("/halt stops the pulse under way and rolls it back, nothing more starts, and /regenerate builds the module again", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli");
    const before = e2e.snapshot(project);
    const chat = await e2e.chat(project);
    await chat.prompt("/regenerate tally.plain");
    const pulse = await midPulse(chat, project);
    if (pulse === undefined) {
      await e2e.note("no pulse was under way to halt");
      await e2e.endChat(chat, { chain: TALLY });
      return;
    }
    if (uncommitted(project.dir, "tally").length === 0) await e2e.note("the pulse was halted before its agent had changed the codebase: the rollback had nothing to undo");

    expectHandledAtOnce(ctx.expect, `/halt ${pulse}`, await chat.prompt(`/halt ${pulse}`));
    const finishedEntry = () => chat.entries().find((entry) => entry.kind === "job.finished" && entry.job === pulse);
    await waitUntil(() => finishedEntry() !== undefined, { timeoutMs: 5 * 60_000, everyMs: 1000, signal: ctx.signal });
    const halted = finishedEntry() as { status?: string; landed?: boolean; stoppedBy?: string } | undefined;
    ctx.expect.soft(halted, `pulse ${pulse}, halted, never ended`).toBeDefined();
    ctx.expect.soft(halted?.status, `pulse ${pulse}, halted, did not end stopped`).toBe("stopped");
    ctx.expect.soft(halted?.landed, `pulse ${pulse}, halted, landed`).not.toBe(true);
    ctx.expect.soft(halted?.stoppedBy, "the ledger does not say the person stopped the pulse they halted").toBe("person");
    // Stopped and rolled back: nothing of it left in the code, nothing more started in its codebase.
    await sleep(30_000);
    ctx.expect.soft(uncommitted(project.dir, "tally"), "the halted pulse's changes are left in plain_modules/tally").toEqual([]);
    // And the chat is told so: rolled back, not still on disk.
    const told = chat.pulseLine(pulse);
    ctx.expect.soft(told, `the chat was not told pulse ${pulse} ended`).toBeDefined();
    ctx.expect.soft(told ?? "", "the chat's line for the halted pulse does not say it was rolled back").toMatch(/rolled back/);
    ctx.expect.soft(told ?? "", "the chat's line for the halted pulse says its changes are still on disk").not.toMatch(/still on disk/);
    const queued = chat.entries().filter((entry) => entry.kind === "job.queued").map((entry) => entry.job);
    ctx.expect.soft(queued, "a pulse started after the one under way was halted").toEqual([pulse]);

    // Asked for again, the module is built.
    expectHandledAtOnce(ctx.expect, "/regenerate tally.plain", await chat.prompt("/regenerate tally.plain"));
    await chat.workDone({ timeoutMs: WORK_MINUTES * 60_000, signal: ctx.signal });
    const { run } = await e2e.endChat(chat, { chain: TALLY });
    const outcome = await expectPromisesKept(ctx.expect, project, run, TALLY, { before, expect: { halted: true } });
    await e2e.judge(outcome, run);
    e2e.expectWithinBudget();
  });

  test.concurrent("the chat's /regenerate refuses what it cannot regenerate, says why, and starts nothing", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("cli");
    // ***plain that does not parse, beside tally: a func-id used twice.
    writeFile(project, "broken.plain", "***definitions***\n\n- :Broken: is a module.\n\n***functional specs***\n\n# twice\n:Broken: does one thing.\n\n# twice\n:Broken: does it again.\n");
    const before = snapshot(project.dir, [".turri"]);
    const chat = await e2e.chat(project);
    const refusals: Array<[string, RegExp]> = [
      ["/regenerate nowhere.plain", /no nowhere\.plain/],
      ["/regenerate tally.plain as fast as you can", /Nothing was started/],
      ["/regenerate tally.plain tally:count-words from scratch", /not both/],
      ["/regenerate broken.plain", /does not parse/],
    ];
    for (const [typed, said] of refusals) {
      const shownBefore = chat.shown().length;
      const from = chat.records.length;
      expectHandledAtOnce(ctx.expect, typed, await chat.prompt(typed));
      await chat.waitFor((record) => record.type === "entry_appended", 10_000, from);
      await sleep(1000);
      ctx.expect.soft(chat.shown().slice(shownBefore).join("\n"), `${typed} was not refused, saying why`).toMatch(said);
    }
    await chat.settled({ timeoutMs: 5 * 60_000 });
    const { run } = await e2e.endChat(chat, { happyPath: false });
    ctx.expect.soft(run.entries.filter((entry) => entry.kind === "job.queued").map((entry) => entry.job), "a refused /regenerate queued a pulse").toEqual([]);
    ctx.expect.soft(run.entries.filter((entry) => entry.kind === "model.call").length, "a refused /regenerate called a model").toBe(0);
    ctx.expect.soft(listFiles(join(project.dir, "plain_modules")).filter((file) => !file.startsWith(".turri/")), "a refused /regenerate wrote code").toEqual([]);
    ctx.expect.soft(changedFiles(before, snapshot(project.dir, [".turri"])), "a refused /regenerate changed the project").toEqual([]);
    await expectNothingRunning(ctx.expect, project, chat.sessionPid() ?? run.result.pid, run.result.pid);
  });
});

// A terminal is a pseudo-terminal, scripts/terminal.py, which Windows has not: its console differs, and is not driven here.
describe.skipIf(process.platform === "win32")("the terminal", () => {
  test.concurrent("in the terminal, /capture asks to open the captured project once it ends, and /regenerate there builds it", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = captureProject(e2e);
    const before = { codebase: snapshot(join(project.dir, CODEBASE), ["plain"]), project: snapshot(project.dir, [CODEBASE, ".turri"]) };
    const plainDir = join(project.dir, CODEBASE, "plain");
    const terminal = await e2e.terminal(project);
    const first = terminal.session(project.dir);
    await waitUntil(() => terminal.exited || first.opened(), { timeoutMs: 2 * 60_000, everyMs: 500 });
    ctx.expect.soft(first.opened(), "turri's chat never opened in the terminal").toBe(true);
    await sleep(3000);

    // The capture runs in the background; once it ends, turri asks whether to open again in the project it wrote.
    // A bare word is what to capture, in /capture: the codebase is written as a path.
    await terminal.type(`/capture ./${CODEBASE}`);
    ctx.expect.soft(
      await waitUntil(() => terminal.exited || existsSync(join(plainDir, ".turri", "capture", "map.md")), { timeoutMs: 2 * 60_000, everyMs: 500 }),
      "the capture never started: no map of the codebase in codebase/plain/.turri/capture/",
    ).toBe(true);
    const asked = await terminal.shows(/Open turri in the newly captured \*\*\*plain project\?/, 60 * 60_000);
    const finished = captureDone(project);
    const captureEnd = { finished, why: "the capture wrote no report", session: first };
    if (!asked) {
      ctx.expect.soft(finished, "the capture finished, and turri never asked to open the captured project").toBe(false);
      const { runs } = await e2e.endTerminal(terminal, [first], { happyPath: true });
      await expectCaptureKept(ctx.expect, e2e, project, runs[0]!.result, before, captureEnd);
      return;
    }

    // Yes - the first answer: turri closes here and opens again in plain/, a project of its own.
    const answeredAt = Date.now();
    terminal.press(KEYS.enter, "Enter, on Yes");
    const second = terminal.session(plainDir, answeredAt);
    await waitUntil(() => terminal.exited || second.opened(), { timeoutMs: 3 * 60_000, everyMs: 500 });
    ctx.expect.soft(second.opened(), "asked to, turri did not open again in the captured project").toBe(true);
    const plain: Project = { fixture: project.fixture, root: project.root, dir: plainDir, runs: project.runs };
    const tips = capturedTips(plainDir);
    ctx.expect.soft(tips.length, `the capture wrote no one module to regenerate: ${tips.join(", ")}`).toBe(1);
    const tip = tips[0];
    if (!second.opened() || tip === undefined) {
      const { runs } = await e2e.endTerminal(terminal, [first], { happyPath: true });
      await expectCaptureKept(ctx.expect, e2e, project, runs[0]!.result, before, captureEnd);
      return;
    }
    const chain: Chain = { plainFile: tip, modules: chainOf(plainDir, tip) };
    const beforePlain = e2e.snapshot(plain);
    await sleep(5000);

    // There, /regenerate - no module named: the one the captured project has - builds it.
    await terminal.type("/regenerate");
    const started = await waitUntil(() => terminal.exited || second.entries().some((entry) => entry.kind === "job.queued"), { timeoutMs: 10 * 60_000, everyMs: 1000 });
    ctx.expect.soft(started && !terminal.exited, "/regenerate in the captured project queued no pulse").toBe(true);
    if (started) await second.workDone({ timeoutMs: WORK_MINUTES * 60_000, signal: ctx.signal });
    const { runs, forced } = await e2e.endTerminal(terminal, [first, second], { chain });
    ctx.expect.soft(forced, "/quit did not leave turri").toBe(false);
    ctx.expect.soft(runs[0]!.result.code, "turri, left with /quit, did not exit 0").toBe(0);

    await expectCaptureKept(ctx.expect, e2e, project, runs[0]!.result, before, captureEnd);
    const outcome = await expectPromisesKept(ctx.expect, plain, runs[1]!, chain, { before: beforePlain });
    if (outcome === "completed" && capturedScenarios(plain.dir)) await expectConformanceTested(ctx.expect, plain, chain);
    await e2e.judge(outcome, runs[1]!);
    e2e.expectWithinBudget();
  });
});
