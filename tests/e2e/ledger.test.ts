import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import {
  asJob,
  describePulseView,
  earlierPulses,
  ledgerDir,
  ledgerProjects,
  pulseView,
  readDrift,
  readLedger,
  runViews,
  type LedgerEntry,
  type LedgerEvent,
} from "@turri-dev/core/project";
import { describe, test } from "vitest";
import { useE2E } from "./library.ts";
import { changedFiles, snapshot, writeFile } from "../../src/project.ts";
import { inHost } from "./host.ts";
import { localPulse } from "./local-pulse.ts";

// A historical run is an input to the SDK. Use the documented v1 JSON lines to exercise recovery
// and interleaved jobs without spending tokens or depending on real failures and retries.
function event(seq: number, job: string, fact: LedgerEvent, run = "older"): LedgerEntry {
  return { v: 1, seq, run, job, module: "hello", ts: new Date(Date.UTC(2025, 0, 1, 0, 0, seq)).toISOString(), ...fact };
}

function history(project: string, file: string, entries: (LedgerEntry | string)[]) {
  const dir = ledgerDir(project);
  mkdirSync(dir, { recursive: true });
  const text = entries.map((entry) => (typeof entry === "string" ? entry : JSON.stringify(entry))).join("\n") + "\n";
  writeFileSync(join(dir, file), file.endsWith(".gz") ? gzipSync(text) : text);
}

const queued = { kind: "job.queued", jobKind: "regenerate", summary: "hello.plain", pulse: 1, waitingOn: [] } satisfies LedgerEvent;
const spent = { input: 20, output: 50, cacheRead: 30, cacheWrite: 0, cost: 0.06 };

describe("ledger durability and isolation", () => {
  test.concurrent("two hosts writing one project retain disjoint complete runs and chat identities", async (ctx) => {
    const e2e = useE2E(ctx);
    const p = e2e.project("hello", { "ledger-keep": 10 });
    // Distinct host homes and pi settings, one shared project.
    const other = e2e.project("hello");
    const visits = await Promise.all([inHost(p, "chats", ctx.signal), inHost(other, "chats", ctx.signal, p.dir)]);
    const runs = runViews(p.dir);
    ctx.expect(runs).toHaveLength(2);
    ctx.expect.soft(new Set(runs.map((r) => r.started?.pid)).size).toBe(2);
    for (const v of visits) {
      const own = readLedger(p.dir).find((e) => e.chat === v.first)!.run;
      const entries = readLedger(p.dir, { run: own });
      ctx.expect.soft(entries[0]?.kind).toBe("run.started");
      ctx.expect.soft(entries.at(-1)?.kind).toBe("run.ended");
      ctx.expect.soft(entries.filter((e) => e.chat).map((e) => e.chat)).toEqual([v.first, v.second, v.second, v.first]);
    }
    ctx.expect.soft(readLedger(other.dir)).toEqual([]);
  });

  test.concurrent("a positive retention budget prunes the oldest compressed run first", async (ctx) => {
    const p = useE2E(ctx).project("hello", { "ledger-keep": 1 });
    // Each valid gzip fits separately, not together. Random data prevents accidental over-compression.
    for (const [stamp, id] of [
      ["01", "old"],
      ["02", "recent"],
    ] as const) {
      const name = `2025-01-${stamp}-${id}-p1.jsonl.gz`;
      history(p.dir, name, [event(1, id, { kind: "job.diff", diff: randomBytes(570000).toString("base64") }, id)]);
      const size = statSync(join(ledgerDir(p.dir), name)).size;
      ctx.expect(size).toBeGreaterThan(524288);
      ctx.expect(size).toBeLessThan(1048576);
    }
    await inHost(p, "chats", ctx.signal);
    ctx.expect.soft(readLedger(p.dir, { kinds: ["job.diff"] }).map((e) => e.run)).toEqual(["recent"]);
    ctx.expect.soft(readLedger(p.dir, { kinds: ["run.ended"] })).toHaveLength(1);
  });

  test.concurrent("ledger discovery honours its depth limit and ignores dependency and scratch trees", (ctx) => {
    const p = useE2E(ctx).project("hello");
    const nested = join(p.dir, "apps", "notes");
    for (const dir of [p.dir, nested, ...[".cache", "node_modules", "plain_modules", "dist"].map((name) => join(p.dir, name))])
      history(dir, "2025-01-01-test-p1.jsonl", [event(1, "a", queued)]);
    ctx.expect.soft(ledgerProjects(p.dir, 1)).toEqual([p.dir]);
    ctx.expect.soft(ledgerProjects(p.dir, 2).sort()).toEqual([p.dir, nested].sort());
  });

  test.concurrent("the live ledger and run report count provider usage and retain tool facts rather than bodies", async (ctx) => {
    const { run, requests, saved, logs } = await localPulse(useE2E(ctx), { debug: true, command: "printf 'test-reply-5842'" });
    const calls = run.entries.filter((e) => e.kind === "model.call");
    ctx.expect(calls.length).toBeGreaterThan(1);
    ctx.expect.soft(calls).toHaveLength(requests.length);
    ctx.expect
      .soft(run.report?.usage.total)
      .toMatchObject({ llm_calls: requests.length, input_tokens: 23 * requests.length, output_tokens: 7 * requests.length });
    ctx.expect.soft(run.view?.pulses).toHaveLength(1);
    const pulse = run.view!.pulses[0]!;
    ctx.expect.soft(calls.every((c) => c.job === pulse.id && c.module === "hello")).toBe(true);
    ctx.expect.soft(pulse.usage).toMatchObject({ input: 23 * requests.length, output: 7 * requests.length });
    ctx.expect.soft(run.entries).toContainEqual(ctx.expect.objectContaining({ kind: "tool.call", tool: "bash", ok: true }));
    ctx.expect.soft(logs.some((f) => f.startsWith("debug/"))).toBe(true);
    ctx.expect.soft(saved.includes("test-reply-5842")).toBe(true);
    ctx.expect.soft(JSON.stringify(run.entries)).not.toMatch(/test-reply-5842|Publish the greeting\.|<implementation reqs>/);
  });
});

describe("imperfect history", () => {
  test.concurrent("an unknown textual kind in a supported ledger version stays readable between recognised events", (ctx) => {
    const p = useE2E(ctx).project("hello");
    const a = event(1, "pulse", queued),
      b = event(3, "pulse", { kind: "job.stage", label: "next" });
    const future = { ...a, seq: 2, kind: "future.operation" };
    history(p.dir, "future.jsonl.gz", [a, JSON.stringify(future), b]);
    ctx.expect.soft(readLedger(p.dir)).toEqual([a, future, b]);
    ctx.expect.soft(readLedger(p.dir, { kinds: ["job.queued", "job.stage"] })).toEqual([a, b]);
  });

  test.concurrent("a partial last line becomes readable exactly once when its writer finishes", (ctx) => {
    const p = useE2E(ctx).project("hello");
    const a = event(1, "pulse", queued),
      b = event(2, "pulse", { kind: "job.stage", label: "finishing" });
    const dir = ledgerDir(p.dir);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "current.jsonl");
    const tail = JSON.stringify(b);
    writeFileSync(file, `${JSON.stringify(a)}\r\n${tail.slice(0, -5)}`);
    ctx.expect.soft(readLedger(p.dir)).toEqual([a]);
    writeFileSync(file, tail.slice(-5), { flag: "a" });
    ctx.expect.soft(readLedger(p.dir)).toEqual([a, b]);
  });

  test.concurrent("real test failure and correction stay on one pulse and only the corrected code lands", async (ctx) => {
    const { run } = await localPulse(useE2E(ctx), { failFirst: true });
    ctx.expect(run.view?.pulses).toHaveLength(1);
    const pulse = run.view!.pulses[0]!;
    ctx.expect.soft(pulse.scripts.filter((s) => !s.mutated).map((s) => s.exit)).toEqual([1, 0]);
    ctx.expect.soft(pulse.finished).toMatchObject({ status: "succeeded", landed: true });
    ctx.expect.soft(pulse.history.some((h) => h.kind === "history.rolledBack")).toBe(false);
    ctx.expect.soft(run.report?.pulses.counts).toMatchObject({ total: 1, landed: 1, failed: 0 });
  });

  test.concurrent("the same pulse id reused by another run keeps each diff and outcome in its own run", (ctx) => {
    const p = useE2E(ctx).project("hello");
    for (const [index, run] of ["run-a", "run-b"].entries()) {
      const result = { kind: "job.finished", status: index ? "failed" : "succeeded", landed: !index, ms: 37, usage: spent } as const;
      history(p.dir, `${index}.jsonl`, [
        event(1, "abcd", queued, run),
        event(2, "abcd", { kind: "job.diff", diff: `+${run}` }, run),
        event(3, "abcd", result, run),
      ]);
    }
    ctx.expect.soft(runViews(p.dir).map((view) => [view.run, view.pulses[0]?.diff?.diff, view.pulses[0]?.finished?.landed])).toEqual([
      ["run-b", "+run-b", false],
      ["run-a", "+run-a", true],
    ]);
  });

  test.concurrent("an earlier pulse preserves every functional case, including same-named behaviours in different modules", (ctx) => {
    const p = useE2E(ctx).project("chain");
    const cases = {
      add: [{ module: "app", funcId: "show" }],
      patch: [{ module: "base", funcId: "show" }],
      again: [{ module: "app", funcId: "retry" }],
      delete: [{ module: "base", funcId: "gone" }],
    };
    history(p.dir, "old.jsonl.gz", [event(1, "sample", { ...queued, cases })]);
    const job = earlierPulses([p.dir], new Set()).jobs[0];
    ctx.expect.soft(job?.cases).toEqual(cases);
    ctx.expect.soft(earlierPulses([p.dir], new Set(["sample"]))).toMatchObject({ runs: [], jobs: [], more: 0 });
  });
  test.concurrent("non-object JSON lines cannot prevent a host from reading subsequent records", (ctx) => {
    const p = useE2E(ctx).project("hello");
    const valid = event(1, "abcd", queued);
    history(p.dir, "bad.jsonl", ["[]", "42", "null", '"oops"', valid]);
    ctx.expect(readLedger(p.dir)).toEqual([valid]);
  });

  test.concurrent("an unfinished run distinguishes queued from interrupted pulses and neither counts as landed", (ctx) => {
    const p = useE2E(ctx).project("hello");
    history(p.dir, "interrupted.jsonl", [event(1, "queued", queued), event(2, "begun", queued), event(3, "begun", { kind: "job.started", waitedMs: 32 })]);
    const [view] = runViews(p.dir);
    ctx.expect.soft(view?.ended).toBeUndefined();
    const [started, waiting] = view!.pulses;
    ctx.expect.soft(describePulseView(started!)).toMatch(/never ended/);
    ctx.expect.soft(describePulseView(waiting!)).toMatch(/never started/);
    for (const pulse of view!.pulses) {
      ctx.expect.soft(asJob(pulse).status).toBe("stopped");
      ctx.expect.soft(pulse.finished).toBeUndefined();
    }
  });

  test.concurrent("events with the same timestamp keep sequence order and an opt-out hides only the diff", (ctx) => {
    const p = useE2E(ctx).project("hello");
    const events = [
      event(1, "abc", queued),
      event(2, "abc", { kind: "job.stage", label: "testing" }),
      event(3, "abc", { kind: "job.diff", diff: "+First change" }),
      event(4, "abc", { kind: "job.diff", diff: "+Last change" }),
    ];
    for (const entry of events) entry.ts = events[0]!.ts;
    history(p.dir, "same-time.jsonl", events);
    const read = readLedger(p.dir, { since: new Date(events[0]!.ts) });
    ctx.expect.soft(read).toEqual(events);
    const pulse = pulseView("ab", read)!;
    ctx.expect.soft(describePulseView(pulse, { diff: false })).not.toContain("+Last change");
    ctx.expect.soft(describePulseView(pulse, { diff: true })).toContain("+Last change");
    ctx.expect.soft(asJob(pulse).diff).toBe("+Last change");
    ctx.expect.soft(pulseView("zzz", read)).toBeUndefined();
  });

  test.concurrent("a failed pulse keeps retries, last gate round, rollback and separate mutation results", (ctx) => {
    useE2E(ctx);
    const script = { kind: "script.run", script: "check.sh", ms: 9, exit: 1, timedOut: false, inPlace: true, signature: "same" } as const;
    const facts: LedgerEvent[] = [
      queued,
      { kind: "job.started", waitedMs: 0 },
      { kind: "gate.round", gate: "unit tests", round: 1, of: 20 },
      script,
      { kind: "job.retried", attempt: 2, of: 3, failure: "build failed" },
      { kind: "gate.round", gate: "unit tests", round: 2, of: 20 },
      script,
      { ...script, mutated: true },
      { kind: "healer.failed", healer: "debugger", ms: 10, error: "no model" },
      { kind: "history.rolledBack", why: "tests failed" },
      { kind: "job.finished", status: "failed", ms: 65000, usage: spent, landed: false, failedForGood: true, error: "tests failed" },
    ];
    const pulse = pulseView(
      "failed",
      facts.map((fact, i) => event(i + 1, "failed", fact)),
    )!;
    ctx.expect.soft(pulse.rounds.get("unit tests")).toEqual({ round: 2, of: 20 });
    ctx.expect.soft(pulse.retried).toMatchObject([{ attempt: 2, failure: "build failed" }]);
    ctx.expect.soft(pulse.history).toMatchObject([{ kind: "history.rolledBack" }]);
    ctx.expect.soft(pulse.healers).toMatchObject([{ error: "no model" }]);
    const text = describePulseView(pulse);
    ctx.expect.soft(text).toMatch(/2 failing.*2 of them the same way/);
    ctx.expect.soft(text).toMatch(/can_it_fail.*1 caught/);
    ctx.expect.soft(asJob(pulse)).toMatchObject({ status: "failed", usage: spent });
  });

  test.concurrent("history pagination skips known pulses before applying the limit across projects", (ctx) => {
    const e2e = useE2E(ctx);
    const a = e2e.project("hello"),
      b = e2e.project("hello");
    for (const [i, dir] of [a.dir, b.dir, a.dir, b.dir].entries()) {
      const run = `run-${i}`;
      const start: LedgerEntry = {
        v: 1,
        seq: 1,
        ts: new Date(Date.UTC(2026, 0, i + 1)).toISOString(),
        kind: "run.started",
        run,
        mode: "host",
        version: null,
        commit: null,
        dirty: null,
        pid: 1,
        platform: "linux",
        node: "24",
      };
      history(dir, `${i}.jsonl`, [start, { ...event(2, `job-${i}`, queued, run), ts: start.ts }]);
    }
    const old = earlierPulses([a.dir, b.dir], new Set(["job-3"]), 2);
    ctx.expect.soft(old.jobs.map((job) => job.id)).toEqual(["job-2", "job-1"]);
    ctx.expect.soft(old.runs.map((run) => run.run)).toEqual(["run-2", "run-1"]);
    ctx.expect.soft(old.more).toBe(1);
  });
});

describe("recording real SDK sessions", () => {
  test.concurrent("a closed run can be read in order without recording chat contents", async (ctx) => {
    const project = useE2E(ctx).project("hello", { "ledger-keep": 10 });
    const { first, second } = await inHost(project, "chats", ctx.signal);
    const entries = readLedger(project.dir);
    ctx.expect
      .soft(entries[0])
      .toMatchObject({ kind: "run.started", client: "Studio", mode: "editor", platform: process.platform, node: process.versions.node });
    ctx.expect.soft(entries.at(-1)).toMatchObject({ kind: "run.ended", ms: ctx.expect.any(Number) });
    ctx.expect
      .soft(entries.every((entry, i) => entry.run === entries[0]?.run && Number.isFinite(Date.parse(entry.ts)) && (i === 0 || entry.seq > entries[i - 1]!.seq)))
      .toBe(true);
    ctx.expect.soft(entries.filter((e) => e.kind === "chat.opened").map((e) => e.chat)).toEqual([first, second]);
    // core-gap: verify the underlying file, not just a projection that might hide private content.
    const dir = ledgerDir(project.dir);
    const files = readdirSync(dir).filter((f) => f.endsWith(".jsonl"));
    ctx.expect(files).toHaveLength(1);
    const raw = readFileSync(join(dir, files[0]!), "utf8");
    ctx.expect.soft(raw).not.toContain("private outcome");
    ctx.expect
      .soft(
        raw
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line)),
      )
      .toEqual(entries);
  });

  test.concurrent("another process compresses the previous run without changing its history", async (ctx) => {
    const project = useE2E(ctx).project("hello", { "ledger-keep": 10 });
    await inHost(project, "chats", ctx.signal);
    const previous = readLedger(project.dir);
    const id = previous[0]!.run;
    await inHost(project, "chats", ctx.signal);
    const files = readdirSync(ledgerDir(project.dir));
    ctx.expect.soft(files.some((name) => name.includes(id) && name.endsWith(".jsonl.gz"))).toBe(true);
    ctx.expect.soft(readLedger(project.dir, { run: id })).toEqual(previous);
    const views = runViews(project.dir);
    ctx.expect.soft(views).toHaveLength(2);
    ctx.expect.soft(views[1]?.run).toBe(id);
    ctx.expect.soft(views[0]?.run).not.toBe(id);
    ctx.expect.soft(views.every((view) => view.started && view.ended)).toBe(true);
  });

  test.concurrent("zero retention prunes closed history but leaves a live writer alone", async (ctx) => {
    const project = useE2E(ctx).project("hello", { "ledger-keep": 0 });
    const live = event(1, "active", { kind: "job.started", waitedMs: 1 }, "live");
    history(project.dir, `2025-01-01-live-p${process.pid}.jsonl`, [live]);
    history(project.dir, "2024-12-31-old-p1.jsonl.gz", [event(1, "old", { kind: "job.started", waitedMs: 3 })]);
    const { first } = await inHost(project, "chats", ctx.signal);
    ctx.expect.soft(first).toBeTruthy();
    ctx.expect.soft(readLedger(project.dir)).toEqual([live]);
  });

  test.concurrent("a blocked ledger warns the host once and both chats still work", async (ctx) => {
    const project = useE2E(ctx).project("hello", { "ledger-keep": 10 });
    writeFile(project, ".turri/ledger", "keep this file");
    const result = await inHost(project, "chats", ctx.signal);
    ctx.expect.soft(result.warnings.filter((text) => /ledger/i.test(text))).toHaveLength(1);
    ctx.expect.soft(result.a).toEqual(["first private outcome"]);
    ctx.expect.soft(result.b).toEqual(["second private outcome"]);
    ctx.expect.soft(readFileSync(ledgerDir(project.dir), "utf8")).toBe("keep this file");
  });

  test.concurrent("a session opened on a non-project leaves no ledger or scratch behind", async (ctx) => {
    const project = useE2E(ctx).project("hello");
    const loose = join(project.root, "loose");
    mkdirSync(loose);
    writeFileSync(join(loose, "notes.txt"), "my codebase");
    const before = snapshot(loose, []);
    const result = await inHost(project, "chats", ctx.signal, loose);
    ctx.expect.soft(result.first).toBeTruthy();
    ctx.expect.soft(readLedger(loose)).toEqual([]);
    ctx.expect.soft(existsSync(ledgerDir(loose))).toBe(false);
    ctx.expect.soft(changedFiles(before, snapshot(loose, []))).toEqual([]);
  });

  test.concurrent("a project inside its build shares one discoverable ledger with the codebase", async (ctx) => {
    const project = useE2E(ctx).project("into");
    const plain = join(project.dir, "plain");
    await inHost(project, "chats", ctx.signal, plain);
    ctx.expect.soft(ledgerDir(plain)).toBe(join(project.dir, ".turri", "ledger"));
    ctx.expect.soft(ledgerProjects(project.dir)).toEqual([plain]);
    ctx.expect.soft(readLedger(plain, { kinds: ["run.started"] })).toHaveLength(1);
    ctx.expect.soft(existsSync(join(plain, ".turri", "ledger"))).toBe(false);
  });
});

describe("reading earlier runs", () => {
  test.concurrent("a host can combine run, job prefix, event kind and inclusive time across archived and current logs", (ctx) => {
    const project = useE2E(ctx).project("hello");
    const entries = [
      event(1, "a123", { kind: "job.stage", label: "before" }),
      event(2, "a123", { kind: "job.stage", label: "boundary" }),
      event(3, "a999", { kind: "job.stage", label: "sibling" }),
      event(4, "a123", { kind: "job.started", waitedMs: 0 }),
      event(5, "a123", { kind: "job.stage", label: "after" }),
      event(6, "a123", { kind: "job.stage", label: "another run" }, "newer"),
    ];
    history(project.dir, "2025-01-02-newer-p2.jsonl", entries.slice(5));
    history(project.dir, "2025-01-01-older-p1.jsonl.gz", entries.slice(0, 5));
    ctx.expect.soft(readLedger(project.dir)).toEqual(entries);
    const query = { run: "older", job: "a12", since: new Date(entries[1]!.ts) };
    ctx.expect.soft(readLedger(project.dir, { ...query, kinds: ["job.stage"] })).toEqual([entries[1], entries[4]]);
    ctx.expect.soft(readLedger(project.dir, { run: "old" })).toEqual([]);
    ctx.expect.soft(readLedger(project.dir, { kinds: [] })).toEqual([]);
  });

  test.concurrent("a damaged archive and incomplete JSON lines do not hide valid events or get rewritten", (ctx) => {
    const project = useE2E(ctx).project("hello");
    const a = event(1, "a", { kind: "job.started", waitedMs: 1 });
    const b = event(2, "a", { kind: "job.stage", label: "still here" });
    history(project.dir, "2025-01-02-older-p2.jsonl", [a, "{", "", JSON.stringify({ ...a, v: 2 }), b, '{"kind":']);
    writeFile(project, ".turri/ledger/2025-01-01-bad-p1.jsonl.gz", "not gzip");
    history(project.dir, "2025-01-03-copy.txt", [a]);
    const before = snapshot(project.dir, []);
    ctx.expect.soft(readLedger(project.dir)).toEqual([a, b]);
    ctx.expect.soft(changedFiles(before, snapshot(project.dir, []))).toEqual([]);
  });

  test.concurrent("the pulse view recovers the last steered diff, retries and cost without mixing a neighbouring job", (ctx) => {
    const project = useE2E(ctx).project("hello");
    const job = "abc001";
    history(project.dir, "2025-01-01-older-p1.jsonl.gz", [
      event(1, job, queued),
      event(2, job, { kind: "job.started", waitedMs: 2 }),
      event(3, job, { kind: "job.diff", diff: "+First" }),
      event(4, "abc002", { ...queued, pulse: 2 }),
      event(5, "abc002", { kind: "job.diff", diff: "+Unrelated" }),
      event(6, job, { kind: "provider.retry", error: "busy", attempt: 1, of: 3, waitMs: 50 }),
      event(7, job, { kind: "job.diff", diff: "+Revised", where: { 0: { file: "hello.plain", line: 4 } } }),
      event(8, job, { kind: "job.finished", status: "succeeded", landed: true, ms: 500, usage: spent }),
    ]);
    const pulses = runViews(project.dir)[0]!.pulses;
    ctx.expect.soft(pulses.map((p) => p.id)).toEqual(["abc002", job]);
    ctx.expect.soft(pulses[0]?.finished).toBeUndefined();
    ctx.expect
      .soft(pulses[1])
      .toMatchObject({ steered: 1, usage: spent, provider: { retries: 1 }, diff: { diff: "+Revised", where: { 0: { file: "hello.plain", line: 4 } } } });
    const shown = describePulseView(pulses[1]!, { diff: true });
    ctx.expect.soft(shown).toContain("+Revised");
    ctx.expect.soft(shown).not.toMatch(/First|Unrelated/);
  });

  test.concurrent("a ledger claiming success cannot mark an unbuilt module as regenerated", (ctx) => {
    const project = useE2E(ctx).project("hello");
    const file = join(project.dir, "hello.plain");
    const before = readDrift(file, project.dir);
    ctx.expect(before[0]?.code).toBeTruthy();
    history(project.dir, "2025-01-01-older-p1.jsonl", [
      event(1, "abcd", queued),
      event(2, "abcd", { kind: "job.finished", status: "succeeded", landed: true, ms: 10, usage: spent }),
    ]);
    ctx.expect.soft(runViews(project.dir)[0]?.pulses[0]?.finished?.landed).toBe(true);
    ctx.expect.soft(readDrift(file, project.dir)).toEqual(before);
    rmSync(ledgerDir(project.dir), { recursive: true });
    ctx.expect.soft(readDrift(file, project.dir)).toEqual(before);
  });
});
