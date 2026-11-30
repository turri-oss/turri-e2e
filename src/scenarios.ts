import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { listFiles } from "./project.ts";

/**
 * A functional spec's scenarios, and the labels turri holds its conformance tests to: a test file labelled
 * `conformance tests of <module>:<func-id>`, and each scenario carried out by a test with
 * `<conformance|acceptance> scenario <scenario-id> of <module>:<func-id>` right above it (docs/regenerating.md,
 * "Exactly the scenarios, labelled").
 *
 * core-gap: the core checks the labels as a conformance pulse ends, and offers no reader of them; the suite reads the
 * fixture's own test plain files, which it wrote, and the tests folder, as the docs describe them.
 */
export interface Scenario {
  module: string;
  funcId: string;
  kind: "conformance" | "acceptance";
  id: string;
}

/** Every scenario of a module's test plain files, `<test-dir>/<module>/<func-id>.plain`. */
export function scenariosOf(projectDir: string, module: string, testDir = "tests"): Scenario[] {
  const dir = join(projectDir, testDir, module);
  if (!existsSync(dir)) return [];
  const scenarios: Scenario[] = [];
  for (const file of listFiles(dir).filter((name) => name.endsWith(".plain"))) {
    const text = readFileSync(join(dir, file), "utf8");
    const funcId = /^func_id:\s*(\S+)\s*$/m.exec(text)?.[1] ?? file.replace(/\.plain$/, "");
    const owner = /^module:\s*(\S+)\s*$/m.exec(text)?.[1] ?? module;
    let kind: Scenario["kind"] | undefined;
    for (const line of text.split("\n")) {
      if (/^\*\*\*conformance tests\*\*\*\s*$/.test(line)) kind = "conformance";
      else if (/^\*\*\*acceptance tests\*\*\*\s*$/.test(line)) kind = "acceptance";
      else if (/^\*\*\*.*\*\*\*\s*$/.test(line)) kind = undefined;
      else if (kind !== undefined) {
        const id = /^# ([a-z0-9][a-z0-9-]*)\s*$/.exec(line)?.[1];
        if (id !== undefined) scenarios.push({ module: owner, funcId, kind, id });
      }
    }
  }
  return scenarios;
}

export function scenarioLabel(scenario: Scenario): string {
  return `${scenario.kind} scenario ${scenario.id} of ${scenario.module}:${scenario.funcId}`;
}

export function fileLabel(module: string, funcId: string): string {
  return `conformance tests of ${module}:${funcId}`;
}

const normalise = (text: string) => text.toLowerCase().replace(/\s+/g, " ");

/** The labels no file of the tests folder carries - matched whole, as turri matches them. */
export function missingLabels(testsDir: string, labels: string[]): string[] {
  const text = normalise(
    listFiles(testsDir, (path) => path === "node_modules" || path.endsWith("/node_modules") || path === ".venv" || path.startsWith(".venv/"))
      .filter((file) => !/(^|\/)\.turri/.test(file))
      .map((file) => {
        try {
          return readFileSync(join(testsDir, file), "utf8");
        } catch {
          return "";
        }
      })
      .join("\n"),
  );
  return labels.filter((label) => !new RegExp(`${normalise(label).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9_]|-[a-z0-9])`).test(text));
}
