import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { ChatSession } from "./chat.ts";
import { waitUntil } from "./processes.ts";
import type { Project } from "./project.ts";
import { readLedgerSince, runEntries, type LedgerEntry } from "./read.ts";
import { plainText, type RunningTurri, type TurriResult } from "./turri.ts";

/**
 * `turri` in a terminal, as a person runs it: its full screen drawn on a pseudo-terminal (scripts/terminal.py), keys
 * typed at it, and its screen read back as text. What the chat does is read from the ledger - and from pi's saved
 * conversations, which the test keeps with the project (`PI_CODING_AGENT_SESSION_DIR`) - not from the screen, which only
 * says what a person would see: a question asked, a line shown.
 */

/** Keys, as the terminal sends them. */
export const KEYS = { enter: "\r", escape: "\u001b", ctrlC: "\u0003" } as const;

/** A picture's escape - kitty's or a DCS - and every other: what `plainText` leaves of a screen is its text. */
const PICTURES = /\u001b[_P^][\s\S]*?\u001b\\/g;

export class Terminal {
  readonly project: Project;
  readonly running: RunningTurri;
  readonly n: number;
  readonly startedAt = Date.now();
  /** Where what was typed and what the screen said are kept, as text. */
  readonly transcript: string;
  /** Where pi keeps the conversations of the chats it saves. */
  readonly sessionsDir: string;
  /** What was typed, in order. */
  readonly typed: string[] = [];
  /** The program the terminal runs - `turri` - which leads its own process group. */
  programPid: number | undefined;
  private screen = "";
  private pending = "";
  /** How many characters of text it has drawn in all - `screen` holds the last of them. */
  private total = 0;

  constructor(project: Project, running: RunningTurri, n: number, files: { transcript: string; sessionsDir: string }) {
    this.project = project;
    this.running = running;
    this.n = n;
    this.transcript = files.transcript;
    this.sessionsDir = files.sessionsDir;
    running.child.stdout?.on("data", (chunk: Buffer) => this.draw(chunk.toString("utf8")));
    running.child.stderr?.on("data", (chunk: Buffer) => {
      const pid = /pty: (\d+)/.exec(chunk.toString("utf8"))?.[1];
      if (pid !== undefined && this.programPid === undefined) this.programPid = Number(pid);
    });
  }

  /** What was drawn, as text - pictures and escapes taken out - the last 4 MB of it. */
  private draw(text: string): void {
    this.pending += text;
    // A picture's escape may come in pieces: hold back from an escape that is not closed yet.
    const open = this.pending.lastIndexOf("\u001b_");
    const upTo = open !== -1 && this.pending.indexOf("\u001b\\", open) === -1 ? open : this.pending.length;
    const drawn = plainText(this.pending.slice(0, upTo).replace(PICTURES, ""));
    this.pending = this.pending.slice(upTo);
    this.total += drawn.length;
    this.screen = (this.screen + drawn).slice(-4_000_000);
  }

  /** How much it has drawn so far: a mark to look for what it draws after. */
  get drawn(): number {
    return this.total;
  }

  /** What it drew after a mark, as `text()` gives it. */
  since(mark: number): string {
    return this.screen.slice(Math.max(0, this.screen.length - (this.total - mark))).replace(/\s+/g, " ");
  }

  private log(line: string): void {
    appendFileSync(this.transcript, `${`${((Date.now() - this.startedAt) / 1000).toFixed(0)}s`.padStart(6)} ${line}\n`);
  }

  /** Everything the terminal has drawn so far, as text, its whitespace runs made one space - for finding what it says. */
  text(): string {
    return this.screen.replace(/\s+/g, " ");
  }

  /** Keys sent as they are. */
  press(keys: string, label = JSON.stringify(keys)): void {
    this.log(`pressed ${label}`);
    this.running.child.stdin?.write(keys);
  }

  /** A line typed into the editor and sent with Enter, a moment after - as a person types it. */
  async type(line: string): Promise<void> {
    this.typed.push(line);
    this.log(`typed: ${line}`);
    this.running.child.stdin?.write(line);
    await sleep(1000);
    this.running.child.stdin?.write(KEYS.enter);
  }

  /**
   * Whether the screen comes to say what `pattern` matches, drawn after `from` - a mark of `drawn` - within `timeoutMs`.
   * Each look reads only what was drawn since the one before, and a little of what came before it.
   */
  async shows(pattern: RegExp, timeoutMs: number, from = 0): Promise<boolean> {
    let looked = from;
    let found = false;
    await waitUntil(
      () => {
        const now = this.total;
        found = pattern.test(this.since(Math.max(from, looked - 4000)));
        looked = now;
        return found || this.exited;
      },
      { timeoutMs, everyMs: 500 },
    );
    this.log(`${found ? "shows" : "never showed"}: ${pattern}`);
    return found;
  }

  get exited(): boolean {
    return this.running.child.exitCode !== null || this.running.child.signalCode !== null;
  }

  /** The chat's session in a project folder: the run that started there since `sinceMs`, as the ledger has it. */
  session(dir: string, sinceMs = this.startedAt): TerminalSession {
    return new TerminalSession(this, dir, sinceMs);
  }

  /**
   * Leave turri as a person does - `/quit` - and wait for it to exit. After `timeoutMs`, SIGTERM, then everything killed,
   * so a turri that never leaves fails the test rather than hanging it.
   */
  async quit(timeoutMs = 120_000): Promise<{ result: TurriResult; forced: boolean }> {
    await this.type("/quit");
    const left = await Promise.race([this.running.done.then(() => true), sleep(timeoutMs).then(() => false)]);
    if (!left) {
      this.running.signal("SIGTERM");
      const termed = await Promise.race([this.running.done.then(() => true), sleep(30_000).then(() => false)]);
      if (!termed) this.running.killGroup();
    }
    const result = await this.running.done;
    this.log(`exited ${result.code ?? result.signal}`);
    appendFileSync(this.transcript, `\n--- the screen, as text, at the end (last 20000 characters) ---\n${this.text().slice(-20_000)}\n`);
    return { result, forced: !left };
  }

  /**
   * What the chats' own turns cost, from pi's saved conversations: each reply as pi priced it.
   * core-gap: the chat's own model calls are not in the ledger.
   */
  ownCost(): number {
    let cost = 0;
    const walk = (dir: string): void => {
      if (!existsSync(dir)) return;
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (entry.name.endsWith(".jsonl")) {
          for (const line of readFileSync(path, "utf8").split("\n")) {
            try {
              const record = JSON.parse(line) as { type?: string; message?: { role?: string; usage?: { cost?: { total?: number } } } };
              if (record.type === "message" && record.message?.role === "assistant") cost += record.message.usage?.cost?.total ?? 0;
            } catch {
              /* not a record */
            }
          }
        }
      }
    };
    walk(this.sessionsDir);
    return cost;
  }
}

/** One chat session of a terminal - the first, or the one turri opened again elsewhere - as the ledger of its folder has it. */
export class TerminalSession implements ChatSession {
  readonly terminal: Terminal;
  readonly dir: string;
  readonly sinceMs: number;
  readonly transcript: string;

  constructor(terminal: Terminal, dir: string, sinceMs: number) {
    this.terminal = terminal;
    this.dir = dir;
    this.sinceMs = sinceMs;
    this.transcript = terminal.transcript;
  }

  /** Its run in the ledger. */
  ledgerRun(): string | undefined {
    return readLedgerSince(this.dir, this.sinceMs - 2000).find((entry) => entry.kind === "run.started")?.run;
  }

  entries(): LedgerEntry[] {
    const run = this.ledgerRun();
    return run !== undefined ? runEntries(this.dir, run) : [];
  }

  /** Whether its chat is open: the ledger says one was. */
  opened(): boolean {
    return this.entries().some((entry) => entry.kind === "chat.opened");
  }

  sessionPid(): number | undefined {
    const started = this.entries().find((entry) => entry.kind === "run.started");
    return started?.kind === "run.started" ? started.pid : undefined;
  }

  processGroup(): number {
    return this.terminal.programPid ?? this.terminal.running.pid;
  }

  /** Wait for its pulses to end: queued, every one finished, and the ledger quiet for `quietMs`. False on `timeoutMs`. */
  async workDone(options: { timeoutMs: number; quietMs?: number; signal?: AbortSignal }): Promise<boolean> {
    const quietMs = options.quietMs ?? 30_000;
    return waitUntil(
      () => {
        if (this.terminal.exited) return true;
        const entries = this.entries();
        const queued = new Set(entries.filter((entry) => entry.kind === "job.queued").map((entry) => entry.job));
        const finished = new Set(entries.filter((entry) => entry.kind === "job.finished").map((entry) => entry.job));
        const last = entries.at(-1)?.ts;
        return queued.size > 0 && [...queued].every((job) => finished.has(job)) && last !== undefined && Date.now() - Date.parse(last) >= quietMs;
      },
      { timeoutMs: options.timeoutMs, everyMs: 2000, ...(options.signal !== undefined ? { signal: options.signal } : {}) },
    ).then((done) => done && !this.terminal.exited);
  }
}
