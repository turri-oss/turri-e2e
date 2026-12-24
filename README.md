# turri-e2e

End-to-end tests for turri. They run real regenerations, captures and launches against a real model, and check the results with assertions. After a larger change to turri, they show whether anything else broke.

They test **turri's promises, not the model's code.** The harness, not the agent, decides what runs and when work is done. So after a real run, what turri promises can be checked on disk, whatever the model wrote: the code is there, it is recorded and committed, it passed turri's own test gate, and nothing else was touched. No test in turri's own repositories calls a model, so nothing else checks these promises.

Every test asserts the promises for whichever way its run ended. **A bad model day still passes; a broken harness still fails.**

## Running it

What the machine needs:

- Node 22.19 or newer, `git` and `bash`
- the fixtures' toolchains: Python 3.12 and [uv](https://docs.astral.sh/uv/). The terminal scenario's pseudo-terminal, `scripts/terminal.py`, runs on the same `python3`.
- model access: whatever turri takes. The defaults are Bedrock's cheap pair, so `AWS_BEARER_TOKEN_BEDROCK` (or the usual AWS credentials) is enough. Any other provider works with its key and the model settings below.

turri's CLI with the core split out is not on npm yet, so the suite runs on checkouts of both. Install each one's dependencies, link the CLI to the core, then link both here:

```bash
(cd ../turri-core && npm ci)
(cd ../turri-cli && npm ci && npm run link:core -- ../turri-core)
npm ci
npm run link -- ../turri-cli ../turri-core     # these are the defaults
```

`npm run link` installs both as links without touching `package.json`, and checks that the CLI runs on the same core the suite reads its results with. Once both are released, pin them instead (`npm i -E @turri-dev/cli@<v> @turri-dev/core@<v>`). `TURRI_BIN` can name any other `bin/turri.mjs`.

```bash
npm test                                   # the suite's own helpers - no model, a few seconds
npm run e2e                                # every scenario, for real
npm run e2e -- core                        # original cross-cutting suite, including real model calls
npm run e2e -- system                      # machine and project readiness, no model
npm run e2e -- parser                      # language and editor contracts, no model
npm run e2e -- prompts                     # chat briefs and coding previews, no model
npm run e2e -- project                     # project discovery, settings and module ownership, no model
npm run e2e -- context                     # client identity, chat attribution and usage, no model
npm run e2e -- ledger                      # recording, retention and history, no model
npm run e2e -- prompts project context ledger  # several library groups in one run
npm run e2e -- system parser prompts project context ledger  # all six library groups, no model key
npm run e2e -- -t "chain"                  # the scenarios whose names match
npm run e2e -- tests/e2e/gates.test.ts     # one file
```

Put group names before Vitest options. Library groups on their own skip the provider preflight automatically. Each group includes `<name>.test.ts` and, where present, `<name>.edges.test.ts`. `core` includes every other E2E file. Register a new model-free library in `scripts/e2e.mjs` under its group name.

The library groups use private settings and disposable projects. Some prompt, context and ledger scenarios run a complete CLI regeneration against a loopback HTTP fixture (`tests/e2e/local-pulse.ts`). It supplies deterministic tool calls and usage through pi's documented provider protocol. There is no model behind it. The real shell, tools, unit gate, history, export and cleanup run normally. These runs never count towards the minimum number of paid-model completions. The privacy scenarios use synthetic values only.

With a local Linux Docker engine running, `system` also starts a fresh `node:24-bookworm` container per machine scenario. Docker may pull the image on first use. The containers have networking disabled, mount the same core and a disposable project read-only and are removed on exit. The Docker engine must be able to mount both directories.

A full run takes about half an hour at 6 runs at once and costs about $6.65 on the default models: the 72 command-line scenarios about $3.70, capture's 40% of that, and the 7 chat scenarios about $2.95 - see "Cost and time" in [docs/scenarios.md](docs/scenarios.md).

Global setup checks the modules and test plain files in copies of the fixtures, including projects in `plain/`, and runs `turri doctor --no-models` there. Only then does it run `turri doctor` with the suite's models. Invalid fixtures or any ✗ stop the suite. `E2E_SKIP_DOCTOR=1` skips these checks.

At the end it prints a summary: each test, how its runs ended, what they cost, and where a failed test's project was kept. Each test's result is also in `e2e-results/<test>.json`.

## Settings

Everything comes from the environment.

| | default | |
| --- | --- | --- |
| `E2E_HARNESS_MODEL` | `amazon-bedrock/global.anthropic.claude-sonnet-5-5:low` | the planner, and a capture's chat and its writers |
| `E2E_CODING_MODEL` | `amazon-bedrock/global.anthropic.claude-haiku-5-5:low` | the agents that write code, the gate skills |
| `E2E_JUDGE_MODEL` | turri's default, the coding model | turri's `judge-model`: the conformance tests' review and the debugger |
| `E2E_REVIEW` | off | turri's code review once the tests pass (it costs) |
| `E2E_CONCURRENCY` | 4 | how many runs that call a model go at once, across every test file |
| `E2E_STRICT` | off | a happy-path run that does not complete fails its test |
| `E2E_DOCKER` | auto | run the Linux machine scenarios when Docker is available; `1` requires them and `0` skips them |
| `E2E_RERUNS` | 0 | how many times an incomplete happy-path regeneration is run again (turri's own resume) before it is judged |
| `E2E_MIN_COMPLETED` | 1 | the fewest happy-path runs of the suite that must complete, so a harness that never lands anything fails |
| `E2E_MAX_COST_USD` | unset | a test whose runs cost more fails; unset, cost is only reported |
| `E2E_KEEP` | `failed` | which tests' project folders are kept: `failed`, `all` or `none` |
| `E2E_WORK_DIR` | `$TMPDIR/turri-e2e` | where each test's project folder goes |
| `E2E_RESULTS_DIR` | `./e2e-results` | where each test writes what it found |
| `E2E_TIMEOUT_MINUTES` | 90 | how long a test may take, waiting for a slot included |

The suite writes the models and `review` into each fixture's `config.turri.yaml` as it copies it. The fixtures turn off what an unattended run does not need: `sentinel`, `launch-after-pulse`, `mutation-testing`, and `debug`, because the cleanup is asserted - all but one test, which checks what debug mode keeps.

## What it asserts

After every regeneration (`src/invariants.ts`), however it ended:

- **It ended as a run:** a run report, and an exit code that matches it. Exit 0 exactly when every module is complete. It ends `refused` only where its test asks for something turri refuses, and then before anything started, saying why.
- **The ledger tells it:**
  - each pulse goes from queued to finished;
  - every pulse that landed made model calls, and they are recorded;
  - a failed pulse means a non-zero exit;
  - no commit to a history failed, and nothing the machine lacked.
- **Why a pulse did not land is kept:** `.turri/pulses/<id>.md` exists for each pulse that started and did not land.
- **History adds up:**
  - every pulse that landed has its commit in its module's `.plaingit`;
  - no pulse that did not land left one, so its work was rolled back whole;
  - the working tree is clean: code, tests and records agree.
- **Cleaned up:**
  - the process groups turri recorded are gone, and so is its record in `$TMPDIR/turri-groups/`;
  - nothing is left in turri's own process group, and no process names the project;
  - nothing is recorded in `.turri/launch/running/`;
  - outside debug mode, each pulse's log is gone, and so are its agents' debug logs and `plain_modules/.turri/tmp/<module>`. Empty folders may stay. In debug mode they are kept.
- **Nothing escaped:** every file outside `plain_modules/` and `.turri/` is byte-identical before and after.
- **It passed turri's own gate:** once anything landed, the project's unit testing script passes on the code again.
- **The run report adds up:** its pulses are the ledger's, its counts match its list, and its usage is its pulses' plus what ran outside them. It has a time to the first landed pulse exactly when a code pulse landed, every gap in the ***plain it lists is one of its pulses', landed as its pulse did, and it points at logs only in debug mode.
- **The export holds only what landed:** `--build-dir` holds exactly the tip's last commit of its code, without turri's own files.

After a run that **completed**:

- **No drift left:** the drift says "Fully regenerated". This is the strongest single check.
- **The code is there**, and it was exported with `--build-dir`.
- **Every functional spec is completed**, as the run report counts them.

**In the chat** - turri's conversation, driven over pi's rpc mode (`src/chat.ts`) or in a terminal of its own (`src/terminal.ts`, on `scripts/terminal.py`) - a run writes no report and exports nothing, and the chat exits 0 when it is left, however its work went. So its run is judged by the ledger and the drift: every check above but the run report's, the export's and the exit code's. On top of that, each pulse's end must have been told to the chat.

The results are read through the core's public interface, `@turri-dev/core/project` (`readDrift`, `readLedger`, `runViews`, `historyLog`), not through the files' formats. Where that interface is not enough, the suite reads what the docs promise on disk, and the code marks the place `core-gap:`. These are the gaps so far:

- whether a module's working tree is at its last commit, and the files of its last commit;
- the process groups' and the launches' records;
- the conformance tests' labels;
- what a capture cost: `turri capture` records nothing in the ledger, so its cost is added up from the lines it prints;
- what the chat's own turns cost: they are not in the ledger either, so they are priced from the chat's replies, or from pi's saved conversations in the terminal.

## Scenarios

See [docs/scenarios.md](docs/scenarios.md) for what each scenario sets up, what it does to turri and what it checks. In short:

| file | what it covers |
| --- | --- |
| `system` | runtime and executable discovery, version boundaries, script inspection, readiness and Docker checks |
| `parser` | CLI and SDK diagnostics, graph navigation, Markdown and templates, inheritance, scenario binding, resource failures and cache recovery |
| `prompts` | chat preparation, rule stability, literal substitutions, nested settings, coding previews and the task received by a provider |
| `project` | discovery, in-place adoption, relocation, settings limits and edits, legacy migration, test ownership and saved chats |
| `context` | chat, listener and session lifetimes, usage accounting, secret masking, truncation and cleanup |
| `ledger` | concurrent writers, retention, recovery, queries, retries, replay and agreement with a real CLI run report |
| `regenerate.test.ts` | the basic test, a chain, `hello` run for real, a second run that does nothing, the run report while it runs |
| `incremental.test.ts` | functional specs changed, deleted, added, renamed, regenerated again by id, and refused by number; a definition changed, an implementation req added; `--from-scratch`; a change made during a run; `--dry-run` |
| `chain.test.ts` | a change below the tip, `--from-scratch-chain`, a codebase that has to start over |
| `failures.test.ts` | a missing toolchain, a missing model, a script that fails whatever the code, a script past its time limit, Ctrl-C, a second Ctrl-C, SIGTERM, SIGHUP, a refusal |
| `kill.test.ts`, `machine.test.ts` | `kill -9` mid-pulse and started again; three turris on one machine |
| `conformance.test.ts` | conformance on, a scenario changed, a scenario-id and a func-id renamed, `turri conform`, `conform --from-scratch`, a functional spec with no scenarios |
| `scripts.test.ts` | no unit testing script, two to guess between, one inside `plain_modules`, a prepare script that fails - each repaired unattended |
| `shapes.test.ts` | two stacks, a base folder, a base folder that is not there |
| `settings.test.ts` | models on the command line, the old `config.yaml`, scripts on a copy, `max-specs-per-pulse: 1`, debug mode, no file named, a project in a folder below |
| `command-line.test.ts` | what is refused before anything is spent: ***plain or a config that does not parse, an option a command does not take, a build folder that would be overwritten, a model the provider does not have |
| `capture.test.ts` | a capture, never run over; a killed capture resumed; the round trip; a `plain/` that is not capture's |
| `capture-from.test.ts` | a codebase's own project: captured from it by default, `plain/base` written by turri, `--in-place` building into it |
| `launch.test.ts` | launched and stopped, a port another turri holds, what a killed turri left running, nothing built to launch |
| `gates.test.ts` | cultivate's retry, escalation, abort and no-artifact rejection |
| `variants.test.ts` | review on; doctor with no credentials |
| `chat.test.ts` | the chat over pi's rpc mode: `/regenerate`, asked in words, `/capture` then `/regenerate` in the captured project, left mid-pulse, `/halt`, refusals; and `turri` in a terminal: `/capture`, reopened in `plain/`, `/regenerate` |

## Parallel

Heavy runs go side by side, never one after another.

- **Separate processes.** Each test has its own temporary fixture. The CLI runs in a process group of its own. SDK sessions run in a child process (`tests/e2e/host.ts`) with a private turri home and pi folder. The prompt tests use pi's turn preparation without submitting a turn to a provider.
- **A concurrency cap.** Every test is `test.concurrent`, and every file runs in its own worker. A provider run or SDK session process first takes one of `E2E_CONCURRENCY` slots, kept on disk (`src/slots.ts`) so the cap holds across workers. The provider's rate limits and the machine set the cap, not vitest.

What several turris on one machine share is left shared on purpose:

- **`$TMPDIR/turri-groups/`:** every test uses the real one. The kill test asserts that what was left is gone, not which turri swept it. Running many at once is itself a test that one turri never stops another's processes.
- **Ports:** each launch gets a free port of its own, except where the test wants two to meet.
- **Provider quotas:** turri waits out throttling. The cap keeps it from taking over.

## Writing a test

Before capturing a library, review the promises its users rely on and cover gaps here through the public SDK, the CLI or both. Assert observable outcomes. Require a particular error or wording only when it is part of the contract. Do not import private code, mock internal helpers, require a particular call sequence or assume a regenerated implementation has the original file layout.

```ts
test.concurrent("does what turri promises", async (ctx) => {
  const e2e = useE2E(ctx);                                  // cleanup, slots, logs, the result for the summary
  const project = e2e.project("cli", { "conformance-tests": true });
  const { outcome, runs } = await e2e.regenerateAndCheck(
    project, ["tally.plain"],
    { plainFile: "tally.plain", modules: ["tally"] },       // the module, and its requires chain bottom first
    { before: e2e.snapshot(project) },                      // for "nothing escaped"
  );
  if (outcome === "completed") { /* what only a completed run promises */ }
  e2e.expectWithinBudget();
});
```

Use `ctx.expect.soft`, so that one test reports everything that broke at once. Assert what the harness decides, never what the model wrote. When a check depends on the model having done something, look at what happened first, and annotate instead of failing (`ctx.annotate`).

Each test's folder holds the project, plus `turri-<n>.log`, `report-<n>.json` and `build-<n>/` for each run. A failed test's folder is kept, and its path is printed.

The chat is `e2e.chat(project)`: `chat.prompt("/regenerate tally.plain")` types into it, `chat.workDone(...)` waits for its pulses to end and the chat to fall quiet, and `e2e.endChat(chat, { chain })` leaves it and gives back its run, for `expectPromisesKept` as any other. `chat.answer` says how the test answers what the chat asks. Its folder then holds `chat-<n>.log`, a transcript a person reads, and `chat-<n>.jsonl`, every event. `e2e.terminal(project)` is `turri` in a terminal: `terminal.type(...)`, `terminal.shows(/.../)`, and each chat session's run read from its folder's ledger (`terminal.session(dir)`); its transcript is `terminal-<n>.log`.

Then describe the scenario in prose in [docs/scenarios.md](docs/scenarios.md), under a heading that is its test's name.

## In the cloud

`.github/workflows/e2e.yml` runs it on `workflow_dispatch`, with these inputs:

- the CLI's and the core's refs;
- a test filter;
- the concurrency, and strict mode;
- where it runs: Linux (bubblewrap), macOS (Seatbelt) or both;
- whether Linux gets its OS sandbox. Without it, turri runs as it would in a container without bubblewrap, and doctor shows `!`.

The model key goes in the repository's secrets (`AWS_BEARER_TOKEN_BEDROCK`). The region and the models go in its variables. `TURRI_REPOS_TOKEN` is a token that can read the turri repositories, if they are private. On Linux, unprivileged user namespaces are allowed so bubblewrap can start. The results and the failed tests' project folders are uploaded as an artifact.

## Open questions

These come from the plan. Each has a default here that a setting changes:

- **Models:** a cheap coding model with a stronger harness model (Haiku, Sonnet). `E2E_*_MODEL` change them.
- **Cost:** reported per test and in total. `E2E_MAX_COST_USD` turns it into a budget.
- **Retries:** none by default. `E2E_RERUNS=1` reruns an incomplete happy-path regeneration once.
- **Trigger:** by hand for now (`workflow_dispatch`). A schedule, or a dispatch from turri's PRs, can be added to the workflow.
- **The cloud machine:** an Ubuntu runner with bubblewrap. Check its first run's `turri doctor` output, which says which OS sandbox it got.
