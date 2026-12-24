import { readdirSync } from "node:fs";

// Expand leading group names to exact file filters. Keep one Vitest run, preflight and results directory.
const libraries = ["system", "parser", "prompts", "project", "context", "ledger"];
const args = process.argv.slice(2);
const groups = new Set();
while (args[0] === "core" || libraries.includes(args[0])) groups.add(args.shift());

const files = [];
if (groups.size) {
  if (args.length && !args[0].startsWith("-")) throw new Error(`Unknown group: ${args[0]}. Choose core, ${libraries.join(", ")}.`);
  for (const file of readdirSync("tests/e2e")) {
    if (!file.endsWith(".test.ts")) continue;
    // A library owns both <name>.test.ts and <name>.edges.test.ts.
    const name = file.replace(/(?:\.edges)?\.test\.ts$/, "");
    if (groups.has(libraries.includes(name) ? name : "core")) files.push(`tests/e2e/${file}`);
  }
  if (!files.length) throw new Error("No tests found for the selected groups.");
  if (!groups.has("core")) process.env.E2E_SKIP_DOCTOR = "1";
}

const cli = new URL("vitest.mjs", import.meta.resolve("vitest/package.json"));
process.argv.splice(2, Infinity, "run", "--project", "e2e", ...files, ...args);
await import(cli.href);
