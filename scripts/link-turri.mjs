// Run the suite on checkouts of turri's CLI and core instead of released packages, without changing this repository's
// manifest or lockfile: both are installed as links into node_modules, with the core's own pi beside them, as the CLI's
// `npm run link:core` does. The `turri` the suite runs, and the core it reads the results through, are then the same.
//
//   npm run link -- [cli checkout] [core checkout]       (default: ../turri-cli ../turri-core)
//
// Each checkout needs its dependencies installed first (`npm ci`), and the CLI checkout its core linked to the same core
// checkout (`npm run link:core -- <core checkout>` in it). Both are checked here and said, never changed.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const [cliArg = "../turri-cli", coreArg = "../turri-core"] = process.argv.slice(2);

function checkout(path, name) {
  const dir = resolve(root, path);
  if (!existsSync(join(dir, "package.json"))) fail(`No checkout of ${name} at ${dir}.`);
  const real = realpathSync(dir);
  const pkg = JSON.parse(readFileSync(join(real, "package.json"), "utf8"));
  if (pkg.name !== name) fail(`${real} is ${pkg.name ?? "no package"}, not ${name}.`);
  if (!existsSync(join(real, "node_modules"))) fail(`${name} at ${real} has no dependencies installed: run \`npm ci\` there first.`);
  return real;
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

const cli = checkout(cliArg, "@turri-dev/cli");
const core = checkout(coreArg, "@turri-dev/core");

// The CLI runs on the core its own node_modules holds: that must be this core, or the suite would read results with
// one core and regenerate with another.
let cliCore;
try {
  cliCore = realpathSync(dirname(createRequire(join(cli, "package.json")).resolve("@turri-dev/core/package.json")));
} catch {
  cliCore = undefined;
}
if (cliCore !== core) {
  fail(
    `The CLI at ${cli} runs on ${cliCore ?? "no core"}, not ${core}.\n` +
      `Link it first, in the CLI checkout: (cd ${cli} && npm run link:core -- ${core})`,
  );
}

// pi as the core has it installed: the suite reads the core's results through the core's own pi.
const peers = ["pi-coding-agent", "pi-tui"].map((name) => realpathSync(join(core, "node_modules", "@earendil-works", name)));
execFileSync(
  process.execPath,
  [process.env.npm_execpath, "install", "--no-save", "--package-lock=false", "--install-links=false", cli, core, ...peers],
  { cwd: root, stdio: "inherit" },
);
console.log(`Linked turri's CLI (${cli}) and core (${core}). Both run from their sources: the suite sets --conditions=turri-source for turri.`);
