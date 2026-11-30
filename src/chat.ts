import { appendFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import type { Project } from "./project.ts";
import { waitUntil } from "./processes.ts";
import { readLedgerSince, runEntries, type LedgerEntry } from "./read.ts";
import type { RunningTurri, TurriResult } from "./turri.ts";

/**
 * turri's chat, driven as a host or an editor drives it: `turri --mode rpc`, pi's rpc mode - JSON lines in on its
 * standard input, the chat's events out on its standard output (pi's docs/rpc.md). It is the chat a person has in the
 * terminal - turri's extension, its slash commands, its tools, its pulses in the background - with one chat and no
 * screen: what turri shows is in the events, and what it asks - pi's dialogs - is answered here, by the test.
 */

/**
 * A chat session, as the invariants check one: where what it showed is kept, the turri process that ran it - pi's,
 * which records the process groups it starts - and the process group it runs in.
 */
export interface ChatSession {
  transcript: string;
  sessionPid(): number | undefined;
  processGroup(): number;
}

/** One record the chat wrote, as it came, and when - in milliseconds from its start. */
export interface ChatRecord {
  at: number;
  /** The record's own JSON line, to search. */
  line: string;
  record: Record<string, unknown> & { type: string };
}

/** A dialog the chat put to the person - pi's select, confirm, input or editor - and how the test answered it. */
export interface Asked {
  method: string;
  title?: string;
  message?: string;
  options?: string[];
  answer: Answer;
}

/** How the test answers a dialog: a value picked or typed, yes or no, or the dialog dismissed. */
export type Answer = { value: string } | { confirmed: boolean } | { cancelled: true };

/** What the chat said back to a prompt: accepted - handled by a slash command, queued, or started as a turn - or refused. */
export interface PromptResponse {
  success: boolean;
  disposition?: string;
  error?: string;
  /** How long it took to answer, in milliseconds: a slash command that does its work in the background answers at once. */
  ms: number;
}

const DIALOGS = new Set(["select", "confirm", "input", "editor"]);

/** Events that are the chat at work - a turn, a message, a tool, turri telling it something - not a stream's deltas. */
const ACTIVITY = new Set(["agent_start", "agent_end", "agent_settled", "message_end", "entry_appended", "tool_execution_start", "tool_execution_end"]);

type Message = { role?: string; content?: unknown; customType?: string; usage?: { cost?: { total?: number } } };

/** The text of a message's content, its tool calls named. */
function textOf(message: Message | undefined): string {
  const content = message?.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part: { type?: string; text?: string; name?: string }) => (part.type === "text" ? (part.text ?? "") : part.type === "toolCall" ? `[${part.name ?? "tool"}]` : ""))
    .join("");
}

export class Chat implements ChatSession {
  readonly project: Project;
  readonly running: RunningTurri;
  /** Its number in the project: its transcript is `chat-<n>.log`, its records `chat-<n>.jsonl`. */
  readonly n: number;
  readonly startedAt = Date.now();
  readonly records: ChatRecord[] = [];
  readonly asked: Asked[] = [];
  /** What was typed into it, in order. */
  readonly typed: string[] = [];
  /** How the test answers a dialog. By default it dismisses it: a question the test did not expect is not answered for the person. */
  answer: (asked: Omit<Asked, "answer">) => Answer = () => ({ cancelled: true });
  readonly transcript: string;
  private readonly raw: string;
  private busy = false;
  private lastActivity = Date.now();
  private nextId = 0;
  private buffer = "";

  constructor(project: Project, running: RunningTurri, n: number, files: { transcript: string; raw: string }) {
    this.project = project;
    this.running = running;
    this.n = n;
    this.transcript = files.transcript;
    this.raw = files.raw;
    running.child.stdout?.on("data", (chunk: Buffer) => this.take(chunk.toString("utf8")));
  }

  /** Split stdout on LF alone - pi's framing: a JSON string may hold U+2028, which a line reader would split on. */
  private take(text: string): void {
    this.buffer += text;
    for (let at = this.buffer.indexOf("\n"); at !== -1; at = this.buffer.indexOf("\n")) {
      const line = this.buffer.slice(0, at).replace(/\r$/, "");
      this.buffer = this.buffer.slice(at + 1);
      if (line.trim() !== "") this.receive(line);
    }
  }

  private receive(line: string): void {
    let record: ChatRecord["record"];
    try {
      record = JSON.parse(line) as ChatRecord["record"];
    } catch {
      this.log(`?? ${line.slice(0, 300)}`);
      return;
    }
    const at = Date.now() - this.startedAt;
    if (record.type !== "message_update" && record.type !== "tool_execution_update") {
      this.records.push({ at, line, record });
      appendFileSync(this.raw, `${line}\n`);
    }
    if (record.type === "agent_start") this.busy = true;
    if (record.type === "agent_settled") this.busy = false;
    if (ACTIVITY.has(record.type)) this.lastActivity = Date.now();
    this.describe(at, record);
    if (record.type === "extension_ui_request" && DIALOGS.has(String(record.method))) this.respond(record);
  }

  /** A dialog answered as `answer` says, and kept. */
  private respond(record: ChatRecord["record"]): void {
    const question = {
      method: String(record.method),
      ...(typeof record.title === "string" ? { title: record.title } : {}),
      ...(typeof record.message === "string" ? { message: record.message } : {}),
      ...(Array.isArray(record.options) ? { options: record.options.map(String) } : {}),
    };
    const answer = this.answer(question);
    this.asked.push({ ...question, answer });
    this.log(`   answered: ${JSON.stringify(answer)}`);
    this.send({ type: "extension_ui_response", id: record.id, ...answer });
  }

  /** A line of the transcript a person reads: what was typed, what turri showed, what the chat said and did. */
  private describe(at: number, record: ChatRecord["record"]): void {
    const when = `${(at / 1000).toFixed(0).padStart(5)}s`;
    const cut = (text: string, length = 600) => (text.length > length ? `${text.slice(0, length)}…` : text).replace(/\n/g, "\n         ");
    switch (record.type) {
      case "message_end": {
        const message = record.message as Message | undefined;
        if (message?.role === "assistant") this.log(`${when} chat: ${cut(textOf(message))}`);
        else if (message?.role === "custom") this.log(`${when} turri → chat (${message.customType ?? ""}): ${cut(textOf(message), 300)}`);
        break;
      }
      case "entry_appended": {
        const entry = record.entry as { type?: string; customType?: string; data?: { text?: string; command?: string } } | undefined;
        if (entry?.type === "custom" && typeof entry.data?.text === "string") this.log(`${when} shown (${entry.customType ?? ""}): ${cut(entry.data.text)}`);
        break;
      }
      case "tool_execution_start":
        this.log(`${when} tool ${String(record.toolName)} ${cut(JSON.stringify(record.args ?? {}), 300)}`);
        break;
      case "extension_ui_request":
        if (DIALOGS.has(String(record.method))) this.log(`${when} asked (${String(record.method)}): ${String(record.title ?? "")} ${String(record.message ?? "")} ${JSON.stringify(record.options ?? "")}`);
        else if (record.method === "notify") this.log(`${when} notice: ${cut(String(record.message ?? ""))}`);
        break;
      case "response":
        this.log(`${when} response to ${String(record.command)}: ${record.success === true ? "ok" : "refused"} ${JSON.stringify(record.data ?? record.error ?? "")}`);
        break;
      case "agent_start":
      case "agent_settled":
        this.log(`${when} ${record.type === "agent_start" ? "turn starts" : "chat idle"}`);
        break;
    }
  }

  private log(line: string): void {
    appendFileSync(this.transcript, `${line}\n`);
  }

  send(record: Record<string, unknown>): void {
    this.running.child.stdin?.write(`${JSON.stringify(record)}\n`);
  }

  /** Typed into the chat and sent: a slash command or a message. Answered once pi has taken it - not once its work is done. */
  async prompt(message: string, timeoutMs = 120_000): Promise<PromptResponse> {
    const id = `e2e-${++this.nextId}`;
    const sent = Date.now();
    this.typed.push(message);
    this.log(`${`${((sent - this.startedAt) / 1000).toFixed(0)}s`.padStart(6)} typed: ${message}`);
    this.send({ id, type: "prompt", message, ...(this.busy ? { streamingBehavior: "followUp" } : {}) });
    const response = await this.waitFor((record) => record.type === "response" && record.id === id, timeoutMs);
    if (response === undefined) return { success: false, error: `no answer in ${timeoutMs / 1000}s`, ms: Date.now() - sent };
    const data = response.record.data as { disposition?: string } | undefined;
    return {
      success: response.record.success === true,
      ...(data?.disposition !== undefined ? { disposition: data.disposition } : {}),
      ...(typeof response.record.error === "string" ? { error: response.record.error } : {}),
      ms: response.at - (sent - this.startedAt),
    };
  }

  /** The first record that `check` holds for - one come already, or the next - or undefined when `timeoutMs` passed first. */
  async waitFor(check: (record: ChatRecord["record"], line: string) => boolean, timeoutMs: number, from = 0): Promise<ChatRecord | undefined> {
    let found: ChatRecord | undefined;
    const done = await waitUntil(
      () => {
        found = this.records.slice(from).find((each) => check(each.record, each.line));
        return found !== undefined || this.running.child.exitCode !== null;
      },
      { timeoutMs, everyMs: 250 },
    );
    return done ? found : undefined;
  }

  /** Whether the chat's agent is doing nothing: no turn under way. */
  get idle(): boolean {
    return !this.busy;
  }

  /** Whether turri has exited. */
  get exited(): boolean {
    return this.running.child.exitCode !== null || this.running.child.signalCode !== null;
  }

  /** Milliseconds since the chat last did anything - a turn, a message, a tool, turri telling it something. */
  get quietFor(): number {
    return Date.now() - this.lastActivity;
  }

  /** What the chat itself said, a message a turn. */
  said(): string[] {
    return this.records.filter(({ record }) => record.type === "message_end" && (record.message as Message)?.role === "assistant").map(({ record }) => textOf(record.message as Message));
  }

  /** What turri showed under the commands typed: each of its lines' text. */
  shown(): string[] {
    return this.records.flatMap(({ record }) => {
      const entry = record.type === "entry_appended" ? (record.entry as { type?: string; data?: { text?: unknown } }) : undefined;
      return entry?.type === "custom" && typeof entry.data?.text === "string" ? [entry.data.text] : [];
    });
  }

  /** The pulses turri told the chat had ended, by id, with how each ended. */
  pulsesTold(): Map<string, string> {
    const told = new Map<string, string>();
    for (const { record } of this.records) {
      const entry = record.type === "entry_appended" ? (record.entry as { customType?: string; data?: { id?: string; status?: string } }) : undefined;
      if (entry?.customType === "turri_job" && entry.data?.id !== undefined) told.set(entry.data.id, entry.data.status ?? "");
    }
    return told;
  }

  /** What turri told the chat as a pulse ended - its line's text - or undefined when it was not told. */
  pulseLine(id: string): string | undefined {
    let text: string | undefined;
    for (const { record } of this.records) {
      const entry = record.type === "entry_appended" ? (record.entry as { customType?: string; data?: { id?: string; text?: unknown } }) : undefined;
      if (entry?.customType === "turri_job" && entry.data?.id === id && typeof entry.data.text === "string") text = entry.data.text;
    }
    return text;
  }

  /** The tools the chat's agent called, and with what. */
  toolCalls(): Array<{ name: string; args: Record<string, unknown> }> {
    return this.records
      .filter(({ record }) => record.type === "tool_execution_start")
      .map(({ record }) => ({ name: String(record.toolName), args: (record.args ?? {}) as Record<string, unknown> }));
  }

  /**
   * What the chat's own turns cost, as pi priced each reply.
   * core-gap: the chat's own model calls are not in the ledger - only its pulses', its planner's and its healers' are.
   */
  ownCost(): number {
    return this.records.reduce((sum, { record }) => {
      const message = record.type === "message_end" ? (record.message as Message) : undefined;
      return sum + (message?.role === "assistant" ? (message.usage?.cost?.total ?? 0) : 0);
    }, 0);
  }

  /**
   * The ledger's run of this chat: the rpc session that started in the project once the chat did.
   * Its pid is pi's, a child of the `turri` the test started, so it is found by when and how it started.
   */
  ledgerRun(): string | undefined {
    return readLedgerSince(this.project.dir, this.startedAt - 2000).find((entry) => entry.kind === "run.started" && (entry as { mode?: string }).mode === "rpc")?.run;
  }

  /** The process group turri runs in: the `turri` the test started leads it. */
  processGroup(): number {
    return this.running.pid;
  }

  /** The pid that ran the chat's session - pi's - which records the process groups it starts under it. */
  sessionPid(): number | undefined {
    const run = this.ledgerRun();
    const started = run !== undefined ? runEntries(this.project.dir, run).find((entry) => entry.kind === "run.started") : undefined;
    return started?.kind === "run.started" ? started.pid : undefined;
  }

  /** The chat's run in the ledger, every entry. */
  entries(): LedgerEntry[] {
    const run = this.ledgerRun();
    return run !== undefined ? runEntries(this.project.dir, run) : [];
  }

  /** Whether a pulse of the chat's is under way: started, not finished, its agents calling the model. */
  pulseUnderWay(): string | undefined {
    const entries = this.entries();
    const finished = new Set(entries.filter((entry) => entry.kind === "job.finished").map((entry) => entry.job));
    const started = entries.filter((entry) => entry.kind === "job.started" && entry.job !== undefined && !finished.has(entry.job)).map((entry) => entry.job!);
    return started.find((job) => entries.some((entry) => entry.kind === "model.call" && entry.job === job));
  }

  /**
   * Wait for the work the chat started to end: pulses queued and every one finished, nothing new for `quietMs` - in the
   * ledger or the chat - and the chat's agent idle. False when `timeoutMs` passed first, or turri exited.
   */
  async workDone(options: { timeoutMs: number; quietMs?: number; signal?: AbortSignal }): Promise<boolean> {
    const quietMs = options.quietMs ?? 20_000;
    return waitUntil(
      () => {
        if (this.exited) return true;
        const entries = this.entries();
        const queued = new Set(entries.filter((entry) => entry.kind === "job.queued").map((entry) => entry.job));
        const finished = new Set(entries.filter((entry) => entry.kind === "job.finished").map((entry) => entry.job));
        const last = entries.at(-1)?.ts;
        const ledgerQuiet = last === undefined ? Infinity : Date.now() - Date.parse(last);
        return queued.size > 0 && [...queued].every((job) => finished.has(job)) && this.idle && this.quietFor >= quietMs && ledgerQuiet >= quietMs;
      },
      { timeoutMs: options.timeoutMs, everyMs: 2000, ...(options.signal !== undefined ? { signal: options.signal } : {}) },
    ).then((done) => done && !this.exited);
  }

  /** Wait until the chat's agent has nothing under way and nothing new came for `quietMs`. */
  async settled(options: { timeoutMs: number; quietMs?: number }): Promise<boolean> {
    const quietMs = options.quietMs ?? 5000;
    return waitUntil(() => this.exited || (this.idle && this.quietFor >= quietMs), { timeoutMs: options.timeoutMs, everyMs: 500 });
  }

  /**
   * Leave the chat as a host does: its standard input closed, which pi takes as quitting. Waits for turri to exit - and
   * after `timeoutMs`, sends SIGTERM, then kills what is left, so a turri that never leaves fails the test, not hangs it.
   */
  async quit(timeoutMs = 120_000): Promise<{ result: TurriResult; leftInMs: number; forced: boolean }> {
    const asked = Date.now();
    this.log(`${`${((asked - this.startedAt) / 1000).toFixed(0)}s`.padStart(6)} quit: standard input closed`);
    this.running.child.stdin?.end();
    const left = await Promise.race([this.running.done.then(() => true), sleep(timeoutMs).then(() => false)]);
    if (!left) {
      this.running.signal("SIGTERM");
      const termed = await Promise.race([this.running.done.then(() => true), sleep(30_000).then(() => false)]);
      if (!termed) this.running.killGroup();
    }
    const result = await this.running.done;
    return { result, leftInMs: Date.now() - asked, forced: !left };
  }
}
