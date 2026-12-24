import { describeAgents, describeUsage, type AgentTally } from "@turri-dev/core";
import { readLedger } from "@turri-dev/core/project";
import { coreVersion } from "@turri-dev/core/system";
import { describe, test } from "vitest";
import { useE2E } from "./library.ts";
import { inHost } from "./host.ts";

describe("the client and chat behind an event", () => {
  test.concurrent("reopening without a client restores the core identity in both banner and ledger", async (ctx) => {
    const project = useE2E(ctx).project("hello", { "ledger-keep": 10 });
    const banners = await inHost(project, "identity", ctx.signal);
    const version = coreVersion();
    ctx.expect.soft(banners.custom).toMatchObject({ name: "Studio", version: "2.3.4", commit: "0123abc", changed: true });
    ctx.expect.soft(banners.default).toMatchObject({ name: "@turri-dev/core", version: version.version });
    const runs = readLedger(project.dir, { kinds: ["run.started"] });
    ctx.expect.soft(runs).toMatchObject([
      { client: "Studio", version: "2.3.4", mode: "editor", commit: "0123abc", dirty: true },
      { client: "@turri-dev/core", version: version.version, mode: "frontend", commit: version.commit, dirty: version.changed },
    ]);
    ctx.expect.soft(new Set(runs.map((e) => e.run)).size).toBe(2);
  });

  test.concurrent("concurrent chat entries and close events follow their own chat even when another has focus", async (ctx) => {
    const project = useE2E(ctx).project("hello", { "ledger-keep": 10 });
    const { first, second, focus, a, b, delivered } = await inHost(project, "chats", ctx.signal);
    ctx.expect.soft(first).not.toBe(second);
    ctx.expect.soft(focus).toBe(first);
    ctx.expect.soft(a).toEqual(["first private outcome"]);
    ctx.expect.soft(b).toEqual(["second private outcome"]);
    ctx.expect.soft(delivered).toHaveLength(2);
    ctx.expect.soft(delivered).toContainEqual({ chat: first, content: "first private outcome" });
    ctx.expect.soft(delivered).toContainEqual({ chat: second, content: "second private outcome" });
    const events = readLedger(project.dir, { kinds: ["chat.opened", "chat.closed"] });
    ctx.expect.soft(events.map((e) => [e.kind, e.chat])).toEqual([
      ["chat.opened", first],
      ["chat.opened", second],
      ["chat.closed", second],
      ["chat.closed", first],
    ]);
    ctx.expect.soft(new Set(events.map((e) => e.run)).size).toBe(1);
  });
});

describe("usage shown by a front end", () => {
  const empty = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };

  test.concurrent("a usage summary includes cache reads and writes and distinguishes free work from no activity", (ctx) => {
    useE2E(ctx);
    ctx.expect.soft(describeUsage(undefined)).toBe("");
    ctx.expect.soft(describeUsage(empty)).toBe("");
    ctx.expect.soft(describeUsage({ ...empty, output: 999 })).toBe("999 tok");
    ctx.expect.soft(describeUsage({ input: 50, output: 50, cacheRead: 800, cacheWrite: 300, cost: 0.037 })).toBe("1.2k tok · $0.04");
    ctx.expect.soft(describeUsage({ ...empty, cacheRead: 1_500_000 })).toBe("1.5M tok");
  });

  test.concurrent("agent summaries keep each role's turns, compactions, spend and model together", (ctx) => {
    useE2E(ctx);
    const agents: AgentTally[] = [
      { label: "planner", turns: 1, compactions: 0, usage: empty },
      { label: "coder", turns: 4, compactions: 1, usage: { ...empty, input: 2100, cost: 0.12 }, model: "maker/large" },
      { label: "reviewer", turns: 3, compactions: 2, usage: { ...empty, cacheWrite: 500 } },
    ];
    ctx.expect
      .soft(describeAgents(agents))
      .toEqual(["planner · 1 turn", "coder · 4 turns · 1 compaction · 2.1k tok · $0.12 · maker/large", "reviewer · 3 turns · 2 compactions · 500 tok"]);
  });
});
