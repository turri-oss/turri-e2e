import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { FIXTURES, settings } from "./settings.ts";

/** A test's own copy of a fixture: the project, and beside it what the test keeps of its runs. */
export interface Project {
  fixture: string;
  /** The test's folder: the project, the runs' logs and reports. Kept when the test fails. */
  root: string;
  /** The project: the folder turri runs in. */
  dir: string;
  /** How many runs of turri it has had - each run's log and report are numbered. */
  runs: number;
}

/** A value for a key of config.turri.yaml. */
export type ConfigValue = string | number | boolean;

/** Every config key the suite sets: the models and the review, from its settings. */
export function suiteConfig(): Record<string, ConfigValue> {
  return {
    "harness-model": settings.harnessModel,
    "coding-model": settings.codingModel,
    ...(settings.judgeModel !== undefined ? { "judge-model": settings.judgeModel } : {}),
    review: settings.review,
  };
}

/**
 * A new folder for one test, with a copy of the fixture in `project/` and the suite's config written into it: its
 * models, and `config` over the fixture's own keys.
 */
export function newProject(fixture: string, config: Record<string, ConfigValue> = {}): Project {
  const source = join(FIXTURES, fixture);
  if (!existsSync(source)) throw new Error(`No fixture ${fixture} in ${FIXTURES}.`);
  mkdirSync(settings.workDir, { recursive: true });
  const root = mkdtempSync(join(settings.workDir, `${fixture}-`));
  const dir = join(root, "project");
  cpSync(source, dir, { recursive: true });
  makeScriptsRunnable(dir);
  const project: Project = { fixture, root, dir, runs: 0 };
  if (existsSync(join(dir, "config.turri.yaml"))) setConfig(project, { ...suiteConfig(), ...config });
  return project;
}

/** A copy of a project as it is now, its history and records with it: `.plaingit` is found by path, so it moves. */
export function copyProject(from: Project, label = from.fixture): Project {
  const root = mkdtempSync(join(settings.workDir, `${label}-`));
  const dir = join(root, "project");
  cpSync(from.dir, dir, { recursive: true });
  return { fixture: from.fixture, root, dir, runs: 0 };
}

/** Write a file of the project - a testing script, a .plain file - whole, as a person would. */
export function writeFile(project: Project, file: string, text: string): void {
  const path = join(project.dir, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  if (file.endsWith(".sh")) chmodSync(path, 0o755);
}

function makeScriptsRunnable(dir: string): void {
  for (const file of listFiles(dir)) if (file.endsWith(".sh")) chmodSync(join(dir, file), 0o755);
}

/** Set top-level keys of the project's config.turri.yaml: each replaces its line, or is added at the end. */
export function setConfig(project: Project, values: Record<string, ConfigValue>, file = "config.turri.yaml"): void {
  const path = join(project.dir, file);
  let text = existsSync(path) ? readFileSync(path, "utf8") : "";
  for (const [key, value] of Object.entries(values)) {
    const line = `${key}: ${typeof value === "string" ? JSON.stringify(value) : String(value)}`;
    const pattern = new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:.*$`, "m");
    text = pattern.test(text) ? text.replace(pattern, line) : `${text}${text === "" || text.endsWith("\n") ? "" : "\n"}${line}\n`;
  }
  writeFileSync(path, text);
}

/** Add lines - a block such as `models:` - to the end of the project's config.turri.yaml. */
export function appendConfig(project: Project, yaml: string, file = "config.turri.yaml"): void {
  const path = join(project.dir, file);
  const text = existsSync(path) ? readFileSync(path, "utf8") : "";
  writeFileSync(path, `${text}${text === "" || text.endsWith("\n") ? "" : "\n"}${yaml.trimEnd()}\n`);
}

/** A top-level key of the project's config.turri.yaml, as written - unquoted. */
export function configValue(project: Project, key: string, file = "config.turri.yaml"): string | undefined {
  const path = join(project.dir, file);
  if (!existsSync(path)) return undefined;
  const match = new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:\\s*(.*?)\\s*(?:#.*)?$`, "m").exec(readFileSync(path, "utf8"));
  if (match === undefined || match === null) return undefined;
  const value = match[1] ?? "";
  return /^".*"$/.test(value) ? (JSON.parse(value) as string) : value.replace(/^'(.*)'$/, "$1");
}

/** Every file under `dir`, by its path from there with `/`, the folders `skip` names (at any depth) left out. */
export function listFiles(dir: string, skip: (path: string) => boolean = () => false): string[] {
  const files: string[] = [];
  const walk = (folder: string) => {
    let entries;
    try {
      entries = readdirSync(folder, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(folder, entry.name);
      const name = relative(dir, path).split(sep).join("/");
      if (skip(name)) continue;
      if (entry.isDirectory()) walk(path);
      else files.push(name);
    }
  };
  walk(dir);
  return files.sort();
}

/** Every file of a folder and a hash of its bytes - the folders `outside` names left out. */
export type Snapshot = Map<string, string>;

export function snapshot(dir: string, outside: string[]): Snapshot {
  const skip = (path: string) => outside.some((folder) => path === folder || path.startsWith(`${folder}/`));
  const files: Snapshot = new Map();
  for (const file of listFiles(dir, skip)) {
    try {
      files.set(file, createHash("sha256").update(readFileSync(join(dir, file))).digest("hex"));
    } catch {
      files.set(file, "unreadable");
    }
  }
  return files;
}

/** What changed between two snapshots: each file added, removed or changed, by its path. */
export function changedFiles(before: Snapshot, after: Snapshot): string[] {
  const changed: string[] = [];
  for (const [file, hash] of after) {
    if (!before.has(file)) changed.push(`added ${file}`);
    else if (before.get(file) !== hash) changed.push(`changed ${file}`);
  }
  for (const file of before.keys()) if (!after.has(file)) changed.push(`removed ${file}`);
  return changed.sort();
}

/** Take a project's folder away - unless the test failed, or the settings keep every one. Says where a kept one is. */
export function cleanUp(project: Project, failed: boolean): string | undefined {
  if (settings.keep === "all" || (failed && settings.keep === "failed")) return project.root;
  try {
    rmSync(project.root, { recursive: true, force: true });
  } catch {
    // A file a process still writes: left for the machine to clear.
  }
  return undefined;
}

/** Change a file of the project - a .plain file, a test plain file - as a person would between two runs. */
export function editFile(project: Project, file: string, edit: (text: string) => string): void {
  const path = join(project.dir, file);
  const before = readFileSync(path, "utf8");
  const after = edit(before);
  if (after === before) throw new Error(`The edit of ${file} changed nothing - the fixture is not what the test expects.`);
  writeFileSync(path, after);
}

/** Take a file out of the project. */
export function removeFile(project: Project, file: string): void {
  rmSync(join(project.dir, file));
}
