import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { BANNER_ENTRY, createTurri, isChatEntryOf, isTurriError, type Chat, type ClientInfo, type TurriOptions } from "@turri-dev/core";
import { commandTimeoutMs, configSettings, ledgerDir, readLedger, readProjectConfig, type SettingKey } from "@turri-dev/core/project";
import type { Project } from "../../src/project.ts";
import { withSlot } from "../../src/slots.ts";
import { turriEnv } from "../../src/turri.ts";

// A session owns its process and cwd. Run this file with Node in the fixture, never chdir in a Vitest worker.
const probes = {
  prompts,
  chats,
  identity,
  settings,
  layeredConfig,
  overrides,
  lifetime,
  listeners,
  ruleCycle,
  brief,
  limits,
  editSettings,
  conformance,
  persistChats,
  restoreChats,
  refusedScopes,
  reviewChange,
  noChats,
  streams,
  timeouts,
};
type Probe = keyof typeof probes;

export async function inHost<K extends Probe>(
  project: Project,
  probe: K,
  signal: AbortSignal,
  cwd = project.dir,
): Promise<Awaited<ReturnType<(typeof probes)[K]>>> {
  // Bound the number of simultaneous pi runtimes even when all library groups run together.
  const { stdout } = await withSlot(
    () =>
      promisify(execFile)(process.execPath, [fileURLToPath(import.meta.url), probe], {
        cwd,
        signal,
        timeout: 90_000,
        maxBuffer: 8 * 1024 * 1024,
        windowsHide: true,
        env: turriEnv({ TURRI_HOME: join(project.root, "home"), PI_CODING_AGENT_DIR: join(project.root, "pi"), TURRI_UPDATE_CHECK: "off" }),
      }),
    signal,
  );
  return JSON.parse(stdout);
}

async function open(options: TurriOptions = {}) {
  return createTurri({ frontend: {}, persist: false, sessionDir: join(process.env.PI_CODING_AGENT_DIR!, "sessions"), ...options });
}

// pi exposes prompt preparation separately from submitting a turn. No provider request is made.
async function prepare(chat: Chat) {
  const prepared = await chat.session.extensionRunner.emitBeforeAgentStart(
    { messageType: "user", prompt: "What can I build?" },
    { cwd: process.cwd(), customPrompt: "Host preamble" },
  );
  return prepared.systemPromptOptions.forceSystemPrompt ?? "";
}

async function prompts() {
  const session = await open({
    frontend: {
      surface: "Studio {{workspace}} & <panels>",
      systemPrompt: (prompt, { chat }) => `${prompt}\nStudio chat ${chat}`,
    },
  });
  try {
    const chat = await session.chats.open();
    const first = await prepare(chat);
    await session.settings.set("rules-off", ["stdlib", "definitions", "concise-memento"]);
    session.settings.turnOnConformanceTests("hello.plain");
    const changed = await prepare(chat);
    await session.settings.set("rules-off", []);
    const restored = await prepare(chat);
    return { id: chat.id, first, changed, restored };
  } finally {
    await session.dispose();
  }
}

async function ruleCycle() {
  const session = await open();
  try {
    const chat = await session.chats.open();
    const first = await prepare(chat);
    const names = configSettings().find((s) => s.key === "rules-off")?.options ?? [];
    await session.settings.set("rules-off", names);
    const disabled = await prepare(chat);
    await session.settings.set("rules-off", undefined);
    return { first, names, disabled, restored: await prepare(chat) };
  } finally {
    await session.dispose();
  }
}

async function brief() {
  mkdirSync(process.env.TURRI_HOME!, { recursive: true });
  const session = await open({ frontend: { surface: "   ", systemPrompt: (text, { chat }) => `${text}\nSeen by ${chat}` } });
  try {
    const a = await session.chats.open();
    const b = await session.chats.open({ focus: false });
    const [first, second] = await Promise.all([prepare(a), prepare(b)]);
    writeFileSync(join(process.env.TURRI_HOME!, "AGENTS.md"), "Updated & {{literal}} guidance\r\n");
    await session.settings.set("review", true);
    return { a: a.id, b: b.id, first, second, updated: await prepare(b) };
  } finally {
    await session.dispose();
  }
}

async function timeouts() {
  const values: number[] = [];
  for (const env of ["0", "0.25", "invalid", " ", "-5"]) {
    process.env.TURRI_COMMAND_TIMEOUT = env;
    values.push(commandTimeoutMs(process.cwd()));
  }
  return values;
}

async function noChats() {
  const session = await open({ frontend: { sessions: { kind: "none" } } });
  try {
    const aborted = AbortSignal.abort();
    const errors = [];
    for (const action of [() => session.chats.open(), () => session.launches.launch("hello.plain", { signal: aborted })]) {
      try {
        await action();
      } catch (e) {
        if (!isTurriError(e)) throw e;
        errors.push(e.code);
      }
    }
    return { errors, chats: session.chats.list(), jobs: session.work.jobs(), launches: session.launches.list() };
  } finally {
    await session.dispose();
  }
}

async function streams() {
  const session = await open();
  const controller = new AbortController();
  const next = (signal?: AbortSignal) => session.events({ signal })[Symbol.asyncIterator]().next();
  const first = next(controller.signal);
  const second = next();
  controller.abort();
  await session.dispose();
  return [(await first).done, (await second).done];
}

async function lifetime() {
  const session = await open();
  let duplicate, stale, missing, stopped, declined;
  try {
    try {
      await open();
    } catch (e) {
      if (!isTurriError(e)) throw e;
      duplicate = e.code;
    }
    const chat = await session.chats.open();
    stopped = await chat.stop();
    declined = await chat.decline();
    await session.chats.close(chat.id);
    missing = session.chats.get(chat.id) === undefined;
    try {
      chat.info();
    } catch (e) {
      if (!isTurriError(e)) throw e;
      stale = e.code;
    }
  } finally {
    await session.dispose();
  }
  const next = await open();
  try {
    return { duplicate, stale, missing, stopped, declined, replacement: next.chats.list() };
  } finally {
    await next.dispose();
  }
}

async function listeners() {
  const session = await open();
  const kept: unknown[] = [],
    removed: unknown[] = [],
    cancelled: unknown[] = [];
  const controller = new AbortController();
  try {
    const chat = await session.chats.open();
    session.on("entry", () => {
      throw new Error("sample host failure");
    });
    const listen = (list: unknown[], signal?: AbortSignal) =>
      session.on(
        "entry",
        ({ entry }) => {
          if (entry.type === "custom_message" && entry.customType === "turri_command_outcome") list.push(entry.content);
        },
        { signal },
      );
    listen(kept);
    const remove = listen(removed);
    listen(cancelled, controller.signal);
    const send = (content: string) => chat.session.sendCustomMessage({ customType: "turri_command_outcome", content, display: false });
    await send("one");
    remove();
    controller.abort();
    await send("two");
    return { kept, removed, cancelled };
  } finally {
    await session.dispose();
  }
}

async function limits() {
  const session = await open();
  const accepted: Partial<Record<SettingKey, unknown>> = {};
  const rejected: string[] = [];
  const changed: string[] = [];
  try {
    for (const setting of configSettings()) {
      if (setting.kind !== "number" || setting.min === undefined) continue;
      const { key, min } = setting;
      await session.settings.set(key, min);
      accepted[key] = session.settings.get(key);
      for (const invalid of [min - 1, min + 0.5]) {
        const before = readFileSync("config.turri.yaml", "utf8");
        try {
          await session.settings.set(key, invalid);
        } catch (e) {
          if (!isTurriError(e, "refused")) throw e;
          rejected.push(`${key}=${invalid}`);
        }
        if (readFileSync("config.turri.yaml", "utf8") !== before) changed.push(`${key}=${invalid}`);
      }
    }
    return { accepted, rejected, changed };
  } finally {
    await session.dispose();
  }
}

async function editSettings() {
  const session = await open();
  try {
    await session.settings.set("command-timeout", 180);
    await session.settings.set("agent-env.vars", ["ONE", "TWO"]);
    await session.settings.set("models.coding.turn-limit", 0);
    const edited = readProjectConfig(session.cwd);
    await session.settings.set("models.coding.turn-limit", undefined);
    await session.settings.set("agent-env.vars", undefined);
    await session.settings.set("command-timeout", undefined);
    return { edited, final: readProjectConfig(session.cwd), written: readFileSync("config.turri.yaml", "utf8") };
  } finally {
    await session.dispose();
  }
}

async function conformance() {
  const session = await open();
  try {
    return session.settings.turnOnConformanceTests(join(session.cwd, "app.plain"));
  } finally {
    await session.dispose();
  }
}

async function refusedScopes() {
  const session = await open();
  try {
    const refused = [];
    for (const action of [
      () => session.settings.set("module", "other.plain", { global: true }),
      () => session.settings.set("parallel-jobs", 3, { module: "hello" }),
      () => session.settings.set("review", true, { module: "hello", global: true }),
    ]) {
      try {
        await action();
      } catch (error) {
        if (!isTurriError(error, "refused")) throw error;
        refused.push(error.message);
      }
    }
    return refused;
  } finally {
    await session.dispose();
  }
}

async function reviewChange() {
  const session = await open({ overrides: { review: true } });
  try {
    await session.settings.set("review", false);
    return { file: session.settings.get("review"), effective: readProjectConfig(session.cwd).review };
  } finally {
    await session.dispose();
  }
}

async function persistChats() {
  const session = await open({ persist: true });
  try {
    const a = await session.chats.open({ title: "Survivor" });
    const b = await session.chats.open({ title: "Discarded" });
    for (const chat of [a, b]) {
      await chat.session.sendCustomMessage({ customType: "turri_command_outcome", content: chat.info().title, display: false });
      // pi persists a conversation after the first assistant message. Seed saved usage, not a live turn.
      chat.session.sessionManager.appendMessage({
        role: "assistant",
        api: "openai-completions",
        provider: "fixture",
        model: "saved",
        timestamp: Date.now(),
        content: [{ type: "text", text: "Saved reply" }],
        stopReason: "stop",
        usage: usage(5),
      });
      chat.session.setSessionName(`Saved ${chat.info().title}`);
    }
    await session.chats.close(b.id);
    return { open: a.id, closed: b.id };
  } finally {
    await session.dispose();
  }
}

function usage(total: number) {
  return { input: 1, output: 2, cacheRead: 0, cacheWrite: 0, totalTokens: 3, cost: { input: total, output: 0, cacheRead: 0, cacheWrite: 0, total } };
}

async function restoreChats() {
  const session = await open({ persist: true });
  try {
    const chats = await session.chats.restore("last");
    const saved = chats.map((chat) => ({
      title: chat.info().title,
      cost: chat.session.getSessionStats().cost,
      messages: chat.entries().flatMap((e) => (e.type === "custom_message" && e.customType === "turri_command_outcome" ? [e.content] : [])),
    }));
    const before = session.spending().chat;
    for (const chat of chats) chat.session.sessionManager.appendUsage("call", "fixture", "saved", usage(2));
    const active = session.spending().chat;
    for (const chat of chats) await session.chats.close(chat.id);
    return { saved, before, active, after: session.spending().chat };
  } finally {
    await session.dispose();
  }
}

const client: ClientInfo = { name: "Studio", version: "2.3.4", commit: "0123abc", changed: true, mode: "editor" };

function banner(chat: Chat) {
  for (const entry of chat.entries()) if (isChatEntryOf(entry, BANNER_ENTRY)) return entry.data;
  throw new Error("A managed chat opened without a banner");
}

async function chats() {
  const warnings: string[] = [];
  const delivered: Array<{ chat: string; content: unknown }> = [];
  const session = await open({
    client,
    onEvent(event) {
      if (event.type === "notification" && event.level === "warning") warnings.push(event.text);
      if (event.type === "entry" && event.entry.type === "custom_message" && event.entry.customType === "turri_command_outcome") {
        delivered.push({ chat: event.chat, content: event.entry.content });
      }
    },
  });
  try {
    const a = await session.chats.open({ title: "First" });
    const b = await session.chats.open({ title: "Second" });
    await session.chats.focus(a.id);
    const announce = (chat: Chat, content: string) => chat.session.sendCustomMessage({ customType: "turri_command_outcome", content, display: false });
    await Promise.all([announce(a, "first private outcome"), announce(b, "second private outcome")]);
    const outcomes = (chat: Chat) =>
      chat.entries().flatMap((e) => (e.type === "custom_message" && e.customType === "turri_command_outcome" ? [e.content] : []));
    const result = { first: a.id, second: b.id, focus: session.chats.focused(), a: outcomes(a), b: outcomes(b), delivered, warnings };
    await session.chats.close(b.id);
    await session.chats.close(a.id);
    return result;
  } finally {
    await session.dispose();
  }
}

async function identity() {
  async function visit(client?: ClientInfo) {
    const session = await open({ client });
    try {
      return banner(await session.chats.open());
    } finally {
      await session.dispose();
    }
  }
  return { custom: await visit(client), default: await visit() };
}

async function settings() {
  const session = await open();
  try {
    const initial = session.settings.get("parallel-jobs");
    const before = readFileSync("config.yaml", "utf8");
    await session.settings.set("parallel-jobs", 3);
    const adopted = readFileSync("config.turri.yaml", "utf8");
    let refused = false;
    try {
      await session.settings.set("parallel-jobs", -1);
    } catch (error) {
      if (!isTurriError(error, "refused")) throw error;
      refused = true;
    }
    return { initial, before, adopted, refused, current: session.settings.get("parallel-jobs") };
  } finally {
    await session.dispose();
  }
}

async function layeredConfig() {
  const config = readProjectConfig(process.cwd(), "hello");
  return {
    vars: config.agentEnv?.vars,
    files: config.agentEnv?.files,
    tools: config.toolchains,
    parallel: config.parallelJobs,
    module: config.module,
    buildInto: config.buildInto,
    captureFrom: config.captureFrom,
    coding: config.codingModel,
    review: config.review,
  };
}

async function overrides() {
  const session = await open({ overrides: { review: true, pulseMode: "module" } });
  const current = () => {
    const { review, pulseMode } = readProjectConfig(process.cwd());
    return { review, pulseMode };
  };
  let during, edited;
  try {
    during = current();
    await session.settings.set("pulse-mode", "auto");
    edited = current();
  } finally {
    await session.dispose();
  }
  return { during, edited, after: current() };
}

if (import.meta.main) {
  const probe = process.argv[2] as Probe;
  const result = await probes[probe]();
  // One fixture deliberately obstructs the ledger directory with a regular file.
  if (statSync(ledgerDir(process.cwd()), { throwIfNoEntry: false })?.isDirectory() && readLedger(process.cwd(), { kinds: ["model.call"] }).length) {
    throw new Error("Unexpected model call in a model-free fixture");
  }
  process.stdout.write(JSON.stringify(result));
}
