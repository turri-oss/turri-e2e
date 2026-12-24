import { describeUsage } from "@turri-dev/core";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readLedger } from "@turri-dev/core/project";
import { describe, test } from "vitest";
import { useE2E } from "./library.ts";
import { listFiles } from "../../src/project.ts";
import { inHost } from "./host.ts";
import { localPulse } from "./local-pulse.ts";

describe("what leaves a pulse", () => {
  const longOutput = `node -e 'console.log("begin="+process.env.E2E_TOKEN); for(let n=0;n<4500;n++)console.log("diagnostic number "+n);console.log("end="+process.env.E2E_TOKEN)'`;

  test.concurrent("a truncated tool reply and its full debug output both mask the same credential", async (ctx) => {
    const { project, tools } = await localPulse(useE2E(ctx), { debug: true, command: longOutput, env: { E2E_TOKEN: "masked-marker-8787" } });
    ctx.expect.soft(tools.includes("read_output")).toBe(true);
    ctx.expect.soft(tools.includes("end=[E2E_TOKEN]")).toBe(true);
    const dir = join(project.dir, "plain_modules", ".turri", "logs");
    const saved = listFiles(dir)
      .map((file) => readFileSync(join(dir, file), "utf8"))
      .join("\n");
    ctx.expect.soft(saved.includes("begin=[E2E_TOKEN]")).toBe(true);
    ctx.expect.soft(saved.includes("end=[E2E_TOKEN]")).toBe(true);
    ctx.expect.soft((tools + saved).includes("masked-marker-8787")).toBe(false);
  });

  test.concurrent("ordinary completion cleans the full copy of a truncated tool output", async (ctx) => {
    const { project, tools } = await localPulse(useE2E(ctx), { command: longOutput, env: { E2E_TOKEN: "temporary-9331" } });
    ctx.expect.soft(tools.includes("read_output")).toBe(true);
    ctx.expect.soft(listFiles(join(project.dir, "plain_modules", ".turri", "logs"))).toEqual([]);
  });
  test.concurrent("raw and encoded agent values are masked before the provider, debug log and ledger see them", async (ctx) => {
    const canary = "apricot grove/+29";
    const encoded = encodeURIComponent(canary);
    const result = await localPulse(useE2E(ctx), {
      debug: true,
      env: { E2E_COLOUR: canary },
      command: `node -e 'const s = process.env.E2E_COLOUR; const u = encodeURIComponent(s); console.log("observed",s,u,u.replace(/%20/g,"+"))'`,
    });
    const masked = "observed [E2E_COLOUR] [E2E_COLOUR] [E2E_COLOUR]";
    ctx.expect.soft(result.tools).toContain(masked);
    ctx.expect.soft(result.saved.includes(masked)).toBe(true);
    for (const text of [
      result.requests.join("\n"),
      result.saved,
      result.run.result.output,
      JSON.stringify(result.run.entries),
      JSON.stringify(result.run.report),
    ]) {
      for (const secret of [canary, encoded, encoded.replace(/%20/g, "+")]) ctx.expect.soft(text.includes(secret)).toBe(false);
    }
  });

  test.concurrent("overlapping dotenv values use the longest match and explicit host values win", async (ctx) => {
    const result = await localPulse(useE2E(ctx), {
      dotenv: 'SHORT=nectarine\nexport LONG="nectarine-lake"\nEXPLICIT=obsolete\nTINY=eu\n',
      env: { EXPLICIT: "skyline-32" },
      command: `node -e 'const e=process.env; console.log("values="+[e.LONG,e.SHORT,e.EXPLICIT,e.TINY,e.EXPLICIT.startsWith("sky")].join("|"))'`,
    });
    ctx.expect.soft(result.tools).toContain("values=[LONG]|[SHORT]|[EXPLICIT]|eu|true");
    ctx.expect.soft(result.tools).not.toMatch(/nectarine|skyline-32|obsolete|\[SHORT\]-lake/);
  });

  test.concurrent("a shell sees only opted-in host variables and no unlisted value reaches the provider", async (ctx) => {
    const result = await localPulse(useE2E(ctx), {
      env: { E2E_VISIBLE: "visible-example" },
      command: `printf 'exported=%s other=%s\\n' "$E2E_VISIBLE" "\${E2E_UNLISTED-unset}"`,
    });
    ctx.expect.soft(result.tools).toContain("exported=[E2E_VISIBLE] other=unset");
    ctx.expect.soft(result.requests.some((body) => body.includes("host-only-987"))).toBe(false);
  });

  test.concurrent("a failing shell hides its diagnostic value while retaining the error and exit status", async (ctx) => {
    const result = await localPulse(useE2E(ctx), {
      debug: true,
      env: { E2E_FAILURE: "fennel-stem-732" },
      command: `printf 'invalid=%s\\n' "$E2E_FAILURE" >&2; exit 17`,
    });
    ctx.expect.soft(result.tools).toContain("invalid=[E2E_FAILURE]");
    ctx.expect.soft(result.tools).toMatch(/17/);
    ctx.expect.soft(result.saved.includes("fennel-stem-732")).toBe(false);
    ctx.expect.soft(result.run.entries).toContainEqual(ctx.expect.objectContaining({ kind: "tool.call", tool: "bash", ok: false }));
  });

  test.concurrent("a value split across shell writes is hidden without losing surrounding output", async (ctx) => {
    const result = await localPulse(useE2E(ctx), {
      env: { E2E_PHRASE: "clementine-orchard" },
      command: `node -e 'const s=process.env.E2E_PHRASE; process.stdout.write("left="+s.slice(0,7)); setTimeout(()=>console.log(s.slice(7)+"=right"),60)'`,
    });
    ctx.expect.soft(result.tools).toContain("left=[E2E_PHRASE]=right");
    ctx.expect.soft(result.requests.some((body) => body.includes("clementine-orchard"))).toBe(false);
  });

  test.concurrent("a completed pulse drops temporary transcripts but retains its history outside debug mode", async (ctx) => {
    const { project, run, logs } = await localPulse(useE2E(ctx));
    ctx.expect.soft(logs).toEqual([]);
    ctx.expect.soft(run.report?.logs).toBeNull();
    ctx.expect.soft(run.report?.pulses.list).toMatchObject([{ log_file: null, landed: true }]);
    ctx.expect.soft(readLedger(project.dir, { kinds: ["history.committed"] }).length).toBeGreaterThan(0);
  });
});

describe("session boundaries", () => {
  test.concurrent("a chatless client and a pre-cancelled launch cannot start background work", async (ctx) => {
    const p = useE2E(ctx).project("hello");
    ctx.expect.soft(await inHost(p, "noChats", ctx.signal)).toEqual({ errors: ["no-chat", "aborted"], chats: [], jobs: [], launches: [] });
  });

  test.concurrent("pending event consumers finish on cancellation and session disposal", async (ctx) => {
    const p = useE2E(ctx).project("hello");
    ctx.expect.soft(await inHost(p, "streams", ctx.signal)).toEqual([true, true]);
  });
  test.concurrent("reopening a saved conversation bills only new activity and closing keeps the new spend", async (ctx) => {
    const project = useE2E(ctx).project("hello");
    await inHost(project, "persistChats", ctx.signal);
    const result = await inHost(project, "restoreChats", ctx.signal);
    ctx.expect.soft(result).toEqual({ saved: [{ title: "Saved Survivor", cost: 5, messages: ["Survivor"] }], before: 0, active: 2, after: 2 });
  });

  test.concurrent("closed chats reject old handles and cannot leak into a replacement session", async (ctx) => {
    const project = useE2E(ctx).project("hello");
    const state = await inHost(project, "lifetime", ctx.signal);
    ctx.expect.soft(state).toEqual({ duplicate: "session-open", stale: "chat-closed", missing: true, replacement: [], stopped: "idle", declined: "none" });
  });

  test.concurrent("unsubscribed, cancelled and failing listeners do not disturb another chat observer", async (ctx) => {
    const result = await inHost(useE2E(ctx).project("hello"), "listeners", ctx.signal);
    ctx.expect.soft(result).toEqual({ kept: ["one", "two"], removed: ["one"], cancelled: ["one"] });
  });

  test.concurrent("exact token thresholds change units and tiny positive charges remain visible", (ctx) => {
    useE2E(ctx);
    const usage = (n: number) => describeUsage({ input: 0, output: 0, cacheRead: n, cacheWrite: 0, cost: 0.001 });
    ctx.expect.soft(usage(1000)).toBe("1.0k tok · $0.00");
    ctx.expect.soft(usage(1_000_000)).toBe("1.0M tok · $0.00");
  });
});
