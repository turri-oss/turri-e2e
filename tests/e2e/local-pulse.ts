import { once } from "node:events";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import { join } from "node:path";
import type { E2E } from "../../src/e2e.ts";
import { expectPromisesKept } from "../../src/invariants.ts";
import { listFiles, writeFile } from "../../src/project.ts";

// A loopback OpenAI-compatible endpoint configured through pi's normal models.json. Only the
// provider replies are scripted. The CLI, agent tools, shell, test gate, Git and ledger are real.
interface Call {
  name: string;
  args: Record<string, unknown>;
}

function respond(res: ServerResponse, turn: number, call?: Call) {
  const delta = call
    ? { tool_calls: [{ index: 0, id: `call_${turn}`, type: "function", function: { name: call.name, arguments: JSON.stringify(call.args) } }] }
    : { content: "Work complete." };
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const chunk = (delta: object, finish_reason: string | null) => {
    const choices = [{ index: 0, delta, finish_reason }];
    const usage = finish_reason ? { prompt_tokens: 23, completion_tokens: 7, total_tokens: 30 } : undefined;
    res.write(`data: ${JSON.stringify({ id: `reply-${turn}`, object: "chat.completion.chunk", model: "offline", created: 1700000000, choices, usage })}\n\n`);
  };
  chunk({ role: "assistant", ...delta }, null);
  chunk({}, call ? "tool_calls" : "stop");
  res.end("data: [DONE]\n\n");
}

export async function localPulse(
  e2e: E2E,
  options: { debug?: boolean; command?: string; env?: Record<string, string>; dotenv?: string; failFirst?: boolean } = {},
) {
  const project = e2e.project("hello");
  const pi = join(project.root, "pi");
  mkdirSync(pi);
  writeFile(project, "hello.plain", "***implementation reqs***\n\n- Plain text.\n\n***functional specs***\n\n# greet\nWrite hello to hello.txt.\n");
  writeFile(project, "check.sh", '#!/bin/bash\ngrep -qx hello "$1/hello.txt"\n');
  writeFile(
    project,
    "config.turri.yaml",
    [
      "module: hello.plain",
      "review: false",
      "mutation-testing: false",
      "sentinel: false",
      "launch-after-pulse: false",
      "conformance-tests: false",
      `debug: ${options.debug ?? false}`,
      "ledger-keep: 10",
      "unittests-script: check.sh",
      "harness-model: fixture/offline",
      "coding-model: fixture/offline",
      "judge-model: fixture/offline",
      "agent-env:",
      `  vars: ${JSON.stringify(Object.keys(options.env ?? {}))}`,
      `  files: ${options.dotenv ? '[".env"]' : "[]"}`,
      "",
    ].join("\n"),
  );
  if (options.dotenv) writeFile(project, ".env", options.dotenv);
  const submit = {
    name: "submit_work",
    args: { summary: "Publish the greeting.", changes: [{ file: "hello.txt", funcIds: ["greet"], what: "Store the greeting." }] },
  };
  const calls: Call[] = [
    ...(options.failFirst ? [{ name: "write", args: { path: "hello.txt", content: "goodbye\n" } }, submit] : []),
    ...(options.command ? [{ name: "bash", args: { command: options.command } }] : []),
    { name: "write", args: { path: "hello.txt", content: "hello\n" } },
    submit,
    { name: "update_notes", args: { changes: [{ section: "where", action: "add", text: "hello.txt holds the greeting." }] } },
  ];
  const requests: string[] = [];
  const toolResults: string[] = [];
  const server = createServer(async (req, res) => {
    try {
      let body = "";
      req.setEncoding("utf8");
      for await (const part of req) body += part;
      const { messages } = JSON.parse(body) as { messages: Array<{ role: string; content: unknown }> };
      requests.push(body);
      for (const message of messages) if (message.role === "tool") toolResults.push(JSON.stringify(message.content));
      respond(res, requests.length, calls.shift());
    } catch {
      res.writeHead(400).end();
    }
  });
  server.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No loopback port");
    const fixture = {
      api: "openai-completions",
      apiKey: "local-only",
      baseUrl: `http://127.0.0.1:${address.port}/v1`,
      models: [{ id: "offline", name: "Offline", contextWindow: 128000, maxTokens: 4096 }],
    };
    writeFileSync(join(pi, "models.json"), JSON.stringify({ providers: { fixture } }));
    // A fixture reply must never satisfy the suite's minimum number of genuine model completions.
    const before = e2e.snapshot(project);
    const run = await e2e.regenerate(project, ["hello.plain", "--pulse-per-module"], {
      happyPath: false,
      env: {
        TURRI_HOME: join(project.root, "home"),
        PI_CODING_AGENT_DIR: pi,
        NO_PROXY: "127.0.0.1",
        no_proxy: "127.0.0.1",
        E2E_UNLISTED: "host-only-987",
        ...options.env,
      },
    });
    await expectPromisesKept(e2e.ctx.expect, project, run, { plainFile: "hello.plain", modules: ["hello"] }, { before, debug: options.debug });
    e2e.ctx.expect(run.result.code, run.result.output.slice(-1000)).toBe(0);
    e2e.ctx.expect(run.report?.outcome.status).toBe("completed");
    e2e.ctx.expect(readFileSync(join(run.buildDir, "hello.txt"), "utf8").trim()).toBe("hello");
    const logs = listFiles(join(project.dir, ".turri")).filter((name) => /^(jobs|debug|sessions)\//.test(name));
    const saved = logs.map((name) => readFileSync(join(project.dir, ".turri", name), "utf8")).join("\n");
    return { project, run, requests, tools: toolResults.join("\n"), logs, saved };
  } finally {
    server.close();
    server.closeAllConnections();
  }
}
