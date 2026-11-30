import { describe, test } from "vitest";
import { tail } from "../../src/commands.ts";
import { useE2E, type E2E } from "../../src/e2e.ts";
import { expectNothingRunning } from "../../src/invariants.ts";
import type { Project } from "../../src/project.ts";
import { settings } from "../../src/settings.ts";
import type { TurriResult } from "../../src/turri.ts";

/**
 * cultivate's gates - retry, escalation, abort and the no-artifact rejection - which turri's own suites check only by
 * hand ("Trying the gate semantics" in docs/skills-and-gates.md). The fixture is a project whose own skills in
 * .turri/skills/ each exercise one, run with `turri cultivate <skill>` on the coding model. What the harness decides is
 * read from the trace cultivate prints - each step's attempt, each gate's judges and decision - and its exit code.
 */

interface Trace {
  /** Each attempt at the step, in order. */
  attempts: number[];
  /** Each gate decision, in order: advance, retry, escalate or abort. */
  decisions: string[];
  /** Judge lines: one per judge spent. */
  judges: number;
  /** The model each judge spent ran on, as its line names it. */
  judgeModels: string[];
  /** Gates failed for want of an artifact, no judge spent. */
  noArtifact: number;
  /** Whether a step wrote an artifact. */
  wroteArtifact: boolean;
  complete: boolean;
  aborted: boolean;
}

function traceOf(output: string): Trace {
  const lines = output.split("\n");
  return {
    attempts: lines.map((line) => /^> step \S+ attempt (\d+)/.exec(line)?.[1]).filter((n): n is string => n !== undefined).map(Number),
    decisions: lines.map((line) => /^ {2}(advance|retry|escalate|abort) <- gate /.exec(line)?.[1]).filter((d): d is string => d !== undefined),
    judges: lines.filter((line) => /^ {2}judge \d+ /.test(line)).length,
    judgeModels: lines.map((line) => /^ {2}judge \d+ \((.*?)\): /.exec(line)?.[1]).filter((model): model is string => model !== undefined),
    noArtifact: lines.filter((line) => /^> gate \S+ no artifact - failing without spending judges/.test(line)).length,
    wroteArtifact: lines.some((line) => /^ {2}\| /.test(line)),
    complete: lines.some((line) => /^run complete\b/.test(line)),
    aborted: lines.some((line) => /^run aborted at a gate\b/.test(line)),
  };
}

/**
 * The model cultivate runs on: the coding model as `provider/id:level` - with a level, which a gate's judge, given the
 * same model, has to take apart from the model's id.
 */
const MODEL = /:[a-z]+$/.test(settings.codingModel) ? settings.codingModel : `${settings.codingModel}:low`;

/**
 * Run a gated skill of the fixture to its end. Asked to accept a failed gate, it answers nothing: no. Every judge it
 * spends - the gates name no model of their own - runs on the model it was given, its level apart.
 */
async function cultivate(e2e: E2E, project: Project, skill: string): Promise<{ result: TurriResult; trace: Trace }> {
  const result = await e2e.turri(project, ["cultivate", skill, "--model", MODEL], { heavy: true, input: "\n\n\n" });
  await expectNothingRunning(e2e.ctx.expect, project, result.pid);
  const trace = traceOf(result.output);
  e2e.ctx.expect.soft(trace.judgeModels, `a judge ran on another model than ${MODEL}, the one given\n${tail(result.output, 40)}`).toEqual(trace.judgeModels.map(() => MODEL));
  return { result, trace };
}

describe("cultivate's gates", () => {
  test.concurrent("retries a step its gate failed, up to max_retries, and the run ends as its last decision says", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("gates");
    const { result, trace } = await cultivate(e2e, project, "e2e-retry");
    const why = `\n${tail(result.output, 40)}`;
    // The step's first draft cannot know the token the rubric asks for: its gate fails, and with retries left, retries.
    ctx.expect.soft(trace.decisions[0], `the first draft was not sent back to retry${why}`).toBe("retry");
    ctx.expect.soft(trace.attempts, `attempts are not numbered one by one${why}`).toEqual(trace.attempts.map((_, i) => i + 1));
    ctx.expect.soft(trace.attempts.length, `more attempts than max_retries (2) allows${why}`).toBeLessThanOrEqual(3);
    ctx.expect.soft(trace.decisions.length, `a gate decision for each attempt${why}`).toBe(trace.attempts.length);
    ctx.expect.soft(trace.decisions.slice(0, -1).every((decision) => decision === "retry"), `a decision before the last was not retry${why}`).toBe(true);
    ctx.expect.soft(trace.judges, `one judge for each gate with an artifact${why}`).toBe(trace.attempts.length - trace.noArtifact);
    const last = trace.decisions.at(-1);
    if (last === "advance") {
      ctx.expect.soft(result.code, `the gate passed, and cultivate exited ${result.code}${why}`).toBe(0);
      ctx.expect.soft(trace.complete, `the gate passed, and the run is not complete${why}`).toBe(true);
    } else {
      ctx.expect.soft(last, `retries used up end in escalation${why}`).toBe("escalate");
      ctx.expect.soft(trace.attempts.length, `escalated before its retries were used up${why}`).toBe(3);
      ctx.expect.soft(result.code, `escalated with nobody to accept it, and cultivate exited ${result.code}${why}`).toBe(1);
    }
  });

  test.concurrent("with no retries left, a failed gate escalates, and with nobody to accept it the run stops", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("gates");
    const { result, trace } = await cultivate(e2e, project, "e2e-escalate");
    const why = `\n${tail(result.output, 40)}`;
    ctx.expect.soft(trace.attempts, `max_retries: 0 allows one attempt${why}`).toEqual([1]);
    ctx.expect.soft(trace.decisions, `the first failure escalates instead of retrying${why}`).toEqual(["escalate"]);
    ctx.expect.soft(trace.judges, `one judge for the gate, its artifact there${why}`).toBe(trace.attempts.length - trace.noArtifact);
    ctx.expect.soft(trace.aborted, `the escalation was refused, and the run did not stop at the gate${why}`).toBe(true);
    ctx.expect.soft(result.code, `cultivate exits 1 when the run stops at a gate${why}`).toBe(1);
  });

  test.concurrent("on_fail: abort ends the run at the first failure", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("gates");
    const { result, trace } = await cultivate(e2e, project, "e2e-abort");
    const why = `\n${tail(result.output, 40)}`;
    ctx.expect.soft(trace.attempts, `abort allows no retry, whatever max_retries says${why}`).toEqual([1]);
    ctx.expect.soft(trace.decisions, `the first failure aborts${why}`).toEqual(["abort"]);
    ctx.expect.soft(trace.judges, `one judge for the gate, its artifact there${why}`).toBe(trace.attempts.length - trace.noArtifact);
    ctx.expect.soft(trace.aborted, `the run did not stop at the gate${why}`).toBe(true);
    ctx.expect.soft(result.code, `cultivate exits 1 when the run stops at a gate${why}`).toBe(1);
  });

  test.concurrent("a step that wrote no artifact fails its gate without spending a judge", async (ctx) => {
    const e2e = useE2E(ctx);
    const project = e2e.project("gates");
    const { result, trace } = await cultivate(e2e, project, "e2e-no-artifact");
    const why = `\n${tail(result.output, 40)}`;
    if (trace.wroteArtifact) {
      await e2e.note("the model wrote an artifact though told not to: the no-artifact rejection was not reached");
    } else {
      ctx.expect.soft(trace.noArtifact, `the gate did not fail for want of an artifact${why}`).toBe(1);
      ctx.expect.soft(trace.judges, `a judge was spent on no artifact${why}`).toBe(0);
    }
    ctx.expect.soft(trace.decisions, `the failure aborts${why}`).toEqual(["abort"]);
    ctx.expect.soft(result.code, `cultivate exits 1 when the run stops at a gate${why}`).toBe(1);
  });
});
