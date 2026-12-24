# The scenarios

Every scenario the suite runs, one test each, in prose: what it sets up, what it does to turri, and what it checks. A scenario's heading is its test's name, so `npm run e2e -- -t "<a few words of it>"` runs it alone.

Every regeneration in every scenario is also checked against the promises a run keeps however it ends (`src/invariants.ts`, and "What it asserts" in the README). The run report and the exit code agree. A run may end `refused` only where its scenario asks for something turri refuses, and then it started nothing and says why. The ledger tells each pulse from queued to finished, and holds every model call the report counts, at the same cost. The planner ran on the harness model. Every pulse that landed is a commit, and no pulse that did not land left one. Nothing is left running, nothing outside `plain_modules/` and `.turri/` changed, and the unit tests pass again on what landed. A completed run has no drift left, and its export holds exactly what landed. What a scenario says below comes on top of that. A run in the chat is checked the same way, but judged by the ledger and the drift instead of a run report (see [The chat](#the-chat)).

Most scenarios build a fixture first and then change it, so their checks hold whatever the model writes. A happy-path run that does not complete is said beside its test and does not fail it, unless `E2E_STRICT` is set. Where a scenario needs the model to have done something first, it looks, and when the model did not, it says so beside the test rather than failing.

**Fails today** marks a scenario that fails on a bug in turri. It is meant to keep failing until the bug is fixed.

The fixtures are in `fixtures/`:

| fixture | what it is |
| --- | --- |
| `cli` | tally: one module on `stdlib/cli/python-argparse`, two functional specs (`count-words`, `count-lines`), each with a test plain file of two scenarios |
| `hello` | one functional spec whose output is exact: run with no arguments, it prints `hello` |
| `chain` | tally split in two: `app` requires `base` and is built on its code |
| `backend` | greeter: a small HTTP service on `stdlib/backend/python-flask`, with `/health` and `/greet` |
| `duo` | two modules on two stacks - `counter` in Python, `shout` in TypeScript - each with its own `config.turri.<module>.yaml` |
| `based` | tally started from a base folder, `existing/`, which holds a small Python CLI and its tests |
| `capture` | a small Python codebase to capture: `greet hello <name>` and `greet shout <text>` |
| `gates` | no \*\*\*plain: four gated skills of the project's own in `.turri/skills/`, one for each of cultivate's gate decisions |

## System

`npm run e2e -- system` runs the system and system edge scenarios without calling a model. The four Docker scenarios each inspect a project in a path containing spaces, from outside the project. Set `E2E_DOCKER=1` to require Docker.

### the runtime check accepts Node 22.19 and later including a newer major with a lower minor

Check the versions on either side of the support boundary, including an older major with a higher minor. The running Node must be recognised and identified.

### readiness counts only blockers and recovers as each is resolved

Remove two missing requirements one at a time. The count falls from two to one, a remaining limitation permits operation, and information alone leaves the host fully ready.

### plain reports keep findings with their remedies and omit obsolete fixes for passing checks

A host's plain-text report conveys both findings for a problematic script, the fixes and the final verdict. It does not recommend installing a tool that already passed.

### the CLI and SDK reject an unmet project runtime and identify the required version without changing files

Require Node 999. Both the SDK and `turri doctor --no-models` identify the unmet requirement, the command exits unsuccessfully and the project's files are intact.

### a project check uses the supplied path without leaking missing tools into another inspection

Inspect the machine and a Go project concurrently with an empty search path. Only the project inspection reports the module's missing Go requirement. The machine reports missing git and bash.

### the CLI and SDK identify the same core and pi from an unrelated project

Ask the SDK for the running versions and run `turri --version` in a fixture. Both must identify the installed core and pi, without pinning a release number or the rest of the banner.

### a host can distinguish limited operation from missing tools without asking a model

A limited check alone permits operation. Ask `doctor` to inspect an environment with an empty path. A missing git must prevent readiness even alongside a limitation, and the plain-text report must convey the problem, remedy and verdict.

### a Node-only path loses git and bash but still satisfies the project runtime

In Docker expose only the Node tools on the search path. The module requiring Node 22 passes even though the shell and version control checks fail.

### a machine with git and bash but no Go reports the missing project toolchain

On the normal Docker image the shell and git pass. The module requiring Go gets a remedy naming Go 1.25.

### an installed but outdated runtime reports both the installed and required versions

Ask for Node 25 on a Node 24 image. The module's diagnostic must identify the installed version and the upgrade needed.

### a missing test command limits a compatible project while commands in comments do not

On the Node 24 image the module passes. Its testing script invokes the absent `mvn` and mentions `pytest` only in a comment. The script gets a limitation naming only the invoked tool.

### independent modules keep separate missing toolchains in the same inspection

Inspect a Go module and a React module with no tools. Each remedy names just the runtime that module needs.

### an absolute missing system command is reported once even behind a conditional

Repeat a missing command after `&&` and on its own. A third command in a comment is ignored.

### a directory named for a tool does not satisfy its requirement or hide a later executable

Try an empty PATH entry, a repeated directory and an executable under a path with spaces and Unicode. Remove the executable and check again.

### a broken command link and a non-executable target recover when the executable bit is set

On POSIX, add a dangling link, supply its target and finally make it executable. Only the last inspection succeeds.

### Windows honours mixed-case Path and custom executable extensions

On Windows, a compiler with a custom extension is found only after that extension joins the supplied `PathExt`.

### one alternative compiler is sufficient for a C++ project

Supply just `clang` after an empty-path inspection. The project no longer needs a compiler.

### the strictest repeated version pin wins independent of order

Use three Node requirements, including minor versions 9 and 12. Reorder them and check that the remedy still requests 12.

### doctor distinguishes equal and newer patch requirements on the installed runtime

Pin exactly the running Node version, then require one patch newer. The report identifies the installed and requested versions.

### toolchain inference reads imported requirements but ignores vocabulary and functional examples

Mention several languages in examples and a template requiring TypeScript, React and npm. The single remedy is Node.

### unrelated prose does not require a Go compiler and a broken module does not suppress its sibling

Inspect a project containing the verb “go”, a broken module and a real Go requirement. Only the latter needs a compiler.

### script inspection finds wrapped commands once and ignores assignments and comments

Use CRLF, assignments, command substitution, `timeout`, `exec` and repeated commands. Check only the missing commands that run.

### a provider probe requires explicit opt-in and either a project or a named override

Ask the SDK whether a probe would run in empty and configured folders, with and without usable model overrides. No probe is sent.

### the Node floor compares major and minor numerically without using the patch

Compare older majors with large minor numbers, two-component versions and the exact minimum.

### an empty report is ready and repeated blockers with the same name are counted separately

Check the empty verdict, then two different problems attributed to one tool. Both details survive in order.

## Parser

`npm run e2e -- parser` runs the parser and parser edge scenarios through the public `@turri-dev/core/plain` entry and `turri parse` on disposable projects without calling a model. Expectations come from the authored examples, not from one parser invocation used to judge another.

### the CLI and SDK bind scenarios by identity and keep later behaviour out of earlier context

Put scenarios in a custom test directory with deliberately misleading file names. The CLI and SDK must report the correct bindings and counts. Each behaviour sees the instructions so far and only its own scenarios. Parsing leaves the project untouched.

### a three-module chain inherits behaviour while imports supply vocabulary and requirements

Build a summary on the word and line counters. Its inherited behaviours identify their original modules in base-first order. A separate import supplies the summary's label and encoding requirement.

### a consumer can use a base's exported concept but cannot depend on its private vocabulary

The editor offers the exported concept with its origin. Changing the consumer to use a private concept must produce an error naming it.

### an editor can navigate a concept to its definition and recover after a circular definition is fixed

Two definitions refer to each other. After the author breaks the cycle the dependency comes first in the parsed context, and a use points back to the definition's original line.

### a host sees edited includes and can request either a code variable or its expanded value

Include a parameterised greeting. Check the value, the unexpanded placeholder and the text after editing only the included file without restarting the host.

### comments and fenced examples cannot introduce phantom behaviours

Parse a CRLF module with a comment and sample Markdown containing apparent headings. The sample remains content, the comment drops out and only real headings start behaviours.

### a missing linked resource can be supplied locally and its removal is visible without restarting

Supply a missing guide in the template folder, override it beside the module and remove both. Check the resolved link, its source line and the return of the missing-file diagnostic.

### link text cannot refer to different files in a behaviour and its scenarios

Give a behaviour and a scenario the same link text with different targets. The diagnostic must identify the shared label and both files.

### the CLI resolves an extra template folder without letting it replace the standard library

Supply a missing import through `--template-dir` with a space in its path. Adding a local module under an already imported `stdlib/` name must be refused.

### a base cannot silently supply the implementation requirements of a new module

An application with only a base and its own behaviour lacks implementation requirements. Adding a stack import fixes it without losing the base.

### invalid behaviour and scenario IDs identify the heading an author must fix

Check that malformed identifiers in a module and a test plain file are diagnosed with their original line and offending text. Correcting both makes the module valid.

### a scenario cannot use an undefined concept even when the module itself is valid

The error names the test file, scenario and missing concept. Using a concept the module defines resolves it.

### a duplicate scenario across files names both files and a corrected scenario joins its behaviour

Create two test plain files in reverse path order with the same scenario ID for one behaviour. The error identifies both. Renaming one scenario makes both available in path order.

### an absent scenario file means untested but an empty section points to the offending line

Start with an untested behaviour. Add an empty acceptance section and check the file, line and error category through the SDK and CLI. Removing the empty file restores validity.

### renaming a behaviour exposes a stale test binding until the test follows it

Rename a functional spec with scenarios. The diagnostic identifies the stale ID and file. Updating the binding restores the graph links in both directions without renaming the file.

### project checks report stray scenarios without treating them as modules

A scenario file outside its module's test folder must be reported with its intended location alongside a passing module. Asking the CLI to parse the scenario file directly points to its module.

### a circular base chain is refused without hiding a valid sibling module

Check a whole project with two mutually dependent modules and one valid sibling. The CLI reports both failures, retains the successful result and writes nothing.

### outdated inheritance and import keys give actionable corrections instead of silently dropping dependencies

Try `requires:` and `import:` in a valid chain. Each diagnostic names both the old key and its replacement. Reverting to the current spelling restores the chain.

### an editor preserves source text and distinguishes scenario headings from literal examples

Reassemble the highlighted source and check the roles visible at the module, identifiers, section heading, concept and literal. No particular token splits or grammar scope names are required.

### a host can trace an expanded diff to the template and module lines the author can edit

A diff combines an imported definition and a resource link. The surviving lines lead to their original files and line numbers, including the link as written. A deleted line has no current destination.

### completion includes the opening colon but never reuses a closing colon

Check the lone colon, a partial name, punctuation, a completed concept and a second unfinished name with its exact offset.

### concept offsets select the right source after an emoji and accented text

Use each returned range to slice the editor's original text. Both repeated names must match and a spaced phrase must not.

### the graph and completion list expose body-only definitions while the memento keeps Markdown

Two concepts share a bullet containing emphasis and a third reference. Both inspection APIs omit the declarations; the parsed context keeps the whole bullet.

### inspection recovers imported and local concepts then explicit exports before dependencies

Break one import and one base. Inspect the remaining definitions in order, checking each origin and excluding the private definition.

### a missing ordinary base names exactly the unresolved module

Assert the error class and message, then supply the missing module and parse again in the same process.

### an unknown section preserves spelling and the full ordered list of allowed headings

Use a mixed-case heading on line three of a CRLF file. Check the full error and absence of a migration suggestion.

### an obsolete functional bullet quotes the body without its marker and offers migration

The old list syntax must produce the diagnostic that lets a host offer conversion, with the original line and body.

### diff locations keep complete section markers and consume repeated lines once

Map additions in two files and three identical diff lines to two source occurrences. The third is unmatched and section markers retain their asterisks.

### a test-file diff header disambiguates identical scenario text in different files

Reverse the input order with two diff headers. Each addition must map to the file named by its header.

### comments and inline literals hide concepts without changing the next real heading

Check text and roles across a quote, inline code, a heading and a live concept.

### a nested resource appearing and disappearing invalidates both cached failure and success

Keep every parent directory in place. Add and remove a nested schema between checks without touching the module or its scenarios.

### a directory in the first resource folder blocks a valid fallback until removed

**Fails today** - Put a directory over a readable template resource. The error should say it must be a file. Removing the directory should immediately reveal the fallback; a local file then wins. The regenerated parser reports a miss and keeps the error after removal.

### a caller cannot poison another parse by mutating a returned tree

Overwrite an item and clear the returned list. A fresh parse must still contain the original source and selected behaviour.

### same-length edits to a nested template invalidate an otherwise unchanged module

Expand a nested include, inspect its unexpanded variable and replace a word with one of equal length. The next selection uses the edit.

### a missing include is ignored in a comment but required when uncommented

Remove the quote marker, observe the missing template and supply it without restarting.

### a scenario-only edit, deletion and recreation are visible without touching its module

Replace an id with another of the same length, delete the file and restore it. Check the exact selected scenarios each time.

### strict scenario completeness cannot contaminate optional parsing or its cache

Require a test file, check the same module with optional binding, then satisfy strict mode.

### the base64 limit applies at 8192 characters and recovery needs no restart

Compare contiguous runs of 8,191 and 8,192 characters. Splitting the latter into two shorter runs restores validity.

### line endings do not change mixed Markdown, nested list indentation or scenario text

Run LF and CRLF examples through the SDK. Compare the rendered list, emphasis, literal fence and multi-paragraph scenario to the authored strings.

### scenario discovery visits sorted files before sorted subdirectories independent of creation order

Create test files out of order in a root and two nested folders. Assert the exact merged scenario order.

### repeating a direct ancestor does not duplicate its inherited behaviours

Name both a module and its base as direct ancestors. Each contributes its own same-named behaviour exactly once.

### scenario links identify the failing file and scenario and recover with a supplied resource

Check the missing target, scenario id and filename in one error, then add the file and confirm the bound scenario count.

### a definition depending on a sub-bullet reference follows that dependency and its independent peers

Put the only reference in a nested bullet. Check dependency order, peer order and the original indentation.

### a deep chain keeps same-named behaviours and scenarios attached to the correct ancestor

Six modules share a functional id and scenario id. Each inherited entry must retain the right owner and expected text, with the tip's scenario separate.

### a diamond import contributes its shared requirements once in dependency order

Two templates import a common requirement. Check the exact sequence of shared, left, right and local bullets.

### an indirect import cycle fails and removing one edge restores the module

Two imports name each other. Remove the back edge and check again without restarting.

### cycle diagnostics distinguish ten cycles from overflow and keep a deterministic first ten

Generate ten and eleven independent concept cycles. Check the count distinction and every numbered path in the first ten.

### an acceptance scenario cannot reuse a conformance id in the same file

Check both heading lines when two sections use the same id.

### an unclosed scenario fence reports its file and closes only on a matching delimiter

A shorter closing fence is literal. Add a matching fence and verify the example heading stays inside the one scenario.

### invalid list directives never silently discard entries and a repaired scalar works

Reject blank entries, numbers, a mapping and incomplete YAML. A scalar import then supplies its requirement.

### template failures report invalid filters and unresolved names before recovery

Vary one include through prohibited input and an undefined variable before providing valid text.

### code_variable ignores explicit names and keeps the filtered value under the first include argument

Filter the second include argument with no name, an alias and a name starting with a digit. As in the handwritten parser, all three use the first argument's name and the second argument's value.

### a custom standard library refreshes reciprocal stack links without classifying shared templates as stacks

Start with an empty catalogue, add a stack, language, shared template and conformance partner, then remove the partner. Check both directions and fresh discovery.

## Prompts

`npm run e2e -- prompts` inspects managed chats, CLI previews and a real coding request to the loopback fixture, without calling an external model.

### the host keeps its preamble, literal surface and final word on the right chat

Supply global guidance, a preamble and a surface containing braces and angle brackets. Check the guidance occurs once, the surface stays literal, the machine lists its TypeScript tools and the host's chat-specific suffix reaches pi.

### rule exclusions and the standard library catalogue refresh in an open chat

Disable rules by filename and an old name. In the same chat, turn the standard library rule off and then restore all rules. Check the stack and its conformance partner disappear and return together, without dropping unrelated rules or duplicating entries.

### turning on conformance changes the next brief without stale instructions

Start with conformance off, then turn it on through the host. Check that the next brief reflects the change and the project module, without stale guidance or unresolved template directives.

### a module preview carries its own requirements, resources and test command but no authoring rules

Preview a module linking a guide with literal template syntax. Check the coding task carries the guide, functional spec, implementation requirement and unit script, but no chat-only guidance or authoring rules. No pulse starts or project file changes outside scratch.

### disabling every rule removes the wrapper and restoring defaults gives the identical ordered block

Compare rule order with the SDK catalogue, turn them all off, then unset the exclusion. The cached prefix must be reproducible byte for byte.

### the published stack catalogue reaches the authoring rule with its conformance partners

Look up every stack through the public SDK and confirm that its name and any paired template reach the standard library rule.

### concurrent prompt preparation respects hidden chat identity and a blank host surface

Prepare turns concurrently in two chats. Check their individual host suffixes, a shared rules block and no invented surface.

### external guidance and review changes refresh the next turn without templating the author's braces

Load global guidance with a byte order mark, replace it with CRLF text containing literal braces and change review. The next turn sees each change once.

### the chat includes neighbouring projects but excludes dependency, build and hidden folders

Add several neighbouring configs and a module override. Only the actual neighbouring project and override appear with their scope.

### in-place and capture-only projects receive distinct testing and destination instructions

Give the two projects different build and script locations. Check the correct conditional branch in each project's section.

### a linked declaration preserves its JSDoc and literal template examples in the coding preview

Link a TypeScript declaration containing braces and markup. Its entire documented signature must survive rendering.

### a named module script takes priority over discoverable scripts in the published preview

Name a script whose filename contains spaces, with a conflicting fallback at the root. Inspect the actual script text in the coding task.

### a missing project toolchain is called out before the chat suggests a stack

Require Node 999. The machine brief must identify the affected module, requirement and shortage.

### a long linked document is shortened with a whole-file reference while short neighbours remain intact

Preview two resources. The large one has a prefix, character count and whole-file reference. The short one's template syntax stays literal.

### the actual coding request carries its task and testing script without chat rules or template notes

Inspect the system instructions the local provider receives. Require the behaviour, id and script; reject leaked authoring rules, template comments and unexpanded controls.

## Project

`npm run e2e -- project` exercises the project SDK, host settings and `turri parse` on disposable projects.

### discovery is read-only and opening a codebase twice keeps the first project

Preview a codebase with no project, then open it with capture options. Its new `plain/` captures from the parent. Opening it again or discovering it from a source folder finds the same project and keeps the files intact.

### an empty folder and a person's occupied plain folder are left alone

Ask to build into an empty folder and then open a folder with unrelated notes in `plain/`. Neither becomes a project or loses files.

### in-place adoption respects existing builds and moves scratch only after adoption

An existing module build prevents a captured project switching to in-place regeneration. Remove the build, try again and check that the codebase now owns scratch, including an earlier file.

### a nearer module-only configuration takes precedence over a parent project

Place just a module config in a nested folder. The SDK finds the nearer project for a file and its containing folder, then falls back to the parent when the config disappears.

### a module inherits its base's testing settings until it gets its own file

Give the base a test root, review policy and different concurrency. The child inherits the root and review but keeps project concurrency. Its own config then replaces the base's layer, leaving the base alone.

### the CLI and SDK report both conflicting base configs and accept an explicit choice

Give two ancestors separate configs. Both checks name the conflict and the tip's remedy. Add the tip's own file and both checks succeed.

### global, project and module config merge lists but keep project ownership and limits local

Layer a private global config under two local ones. Check list order and deduplication, model thinking inheritance and project-only keys. Global paths and module selection cannot redirect the build.

### the first settings write adopts the whole legacy family and a refused edit changes nothing

Start with legacy project and module files. Save a setting and attempt an invalid edit. Check the original files, copied module comments and adopted values, then show that editing the legacy module file no longer matters.

### an invalid setting is distinct from an unset one and a repair is visible immediately

Read a missing limit and an invalid boolean. Only the latter raises `config-invalid`. Fix it on disk and immediately read the new value.

### saving pulse mode supersedes its override while the review override lasts until disposal

Open with two session overrides. Set pulse mode through the host, check its new value takes effect independently, then dispose and read the file's settings again.

### the editor graph follows both directions of imports, bases and concept references

Add a shared definition and use it twice in one functional spec. Check forward and reverse module links, the declaration's body and location, and a single use in each direction.

### moving a test root detaches stale scenarios and the graph links the replacement by identity

Move a module's effective test folder, leaving the old file behind. Its graph node now has an error and no link. The replacement links to the same functional spec with its new scenario and source line.

### the inventory separates templates, modules and misplaced scenarios across changing test roots

Import a local template and bind a scenario. Override the test root for the module and add a scenario there. The inventory lists both files, flags the previous location and identifies the new config.

### a missing base folder warns without creating it and the warning clears when supplied

Name a missing starting folder. The module remains valid and warns about the path. Supply the folder and check again without restarting.

### only a positive environment timeout overrides the project's seconds and the SDK reports milliseconds

In a private process, change the timeout between calls. Fractional seconds work; zero, blank, negative and malformed overrides fall back to the project.

### an edited settings catalogue cannot alter the next host's choices

Mutate both the outer list and a nested options array. Read the catalogue again and check the original choices.

### configured model choices remain distinct from inherited effective skill models

Set separate chat and default roles. An unset coding key reads as absent, while the coding skill inherits a model until given its own.

### one modern module file prevents another tool's legacy project settings from leaking in

Leave only `config.yaml` and a modern module config. Neither the legacy module selection nor its test folder applies.

### a duplicate key invalidates the whole file until repaired and names the second line

Repeat a boolean setting on line three. Even the valid module setting is ignored until the duplicate is removed.

### a partially written module config falls back to the project and recovers atomically

Leave a list open after a valid key. The whole module layer is ignored, restored on repair and dropped on deletion.

### migrating an old key preserves its comment and never touches an unrelated legacy file

Rename the active launch setting while preserving the commented example, inline comment and another tool's file.

### coexisting old and new keys and unknown module keys are diagnosed without rewriting either file

Check the two kinds of banner diagnostics, effective values and unchanged file hashes.

### rapid equal-length changes and caller mutations cannot poison later config reads

Mutate a nested model choice in memory, then replace two equal-length values on disk. Check fresh reads after both operations.

### all numeric settings accept their minimum and reject lower and fractional values without writing

Exercise every numeric setting exposed to a host, including per-role limits. Check the documented floors and exact file contents after each refusal.

### setting and unsetting nested values preserves neighbouring settings and comments

Add a timeout, agent variables and a role turn limit, then unset them. The role's model and thinking level, other roles, dotenv files and comments survive.

### a global module, module-only concurrency and contradictory settings scopes are refused before writing

Try three invalid scopes and check that no global or module file appeared and the project's text did not change.

### explicitly saving review supersedes a conflicting session override

After opening with review enabled, save `false` through the SDK. Both the file and the effective project setting must report `false`.

### a model version suffix survives a separate thinking level and per-role time limit

Use provider ids ending in `:0`. Check the stored id, the separate thinking level and turn limit, and the resulting coding skill choice.

### a module can refine coding effort without replacing the chat model or inherited turn limit

Try overriding the conversation and setting just the coding effort. Only the latter applies; an inherited limit remains distinct from one written in the module.

### a project resolves a relative test root from its directory even when the caller is elsewhere

Put tests in a sibling path with spaces. Check both the absolute test root and portable relative binding reported by the SDK.

### two projects with identical module names retain independent config and scenario inventories

Alternate between two projects. Only one has a test file; returning to it must restore its own scenario count.

### a codebase's unrelated config.yaml survives setting up a captured project

Start with an application configuration at the root. The new turri project goes in `plain/`, preserving the original file.

### a folder of hidden metadata stays empty until it has a real source file

Open a folder containing only `.gitignore`, then add code. Discovery changes its recommendation without writing files.

### a memento-only plain folder is discovered before project setup

Open a codebase with an existing memento and no config. The existing project wins without any file changes.

### a copied project rebinds modules, templates, config and scenarios to its new path

Read the inventory, copy the project and remove the original. Verify every local path and check the relocated module.

### a sibling build destination never moves project scratch into the application

Give a sibling folder a name beginning with the project name. It is a distinct destination, not a containing directory.

### relocating scratch preserves files at both ends of a name collision

Put conflicting files at both roots plus a unique inner file. Only the unique file moves and neither conflicting file is overwritten.

### a child project with its own settings beats the enclosing build destination

Discover the closest project from a source subfolder. Removing the child config reveals the outer in-place project.

### a build destination must exist and be a directory before its warning clears

Try a missing path, a regular file and finally a folder. Verify both diagnostics, preservation of the file and recovery.

### a seed folder conflicts with building in place unless the destination is the captured codebase

Configure two starting points, then use an equivalent relative path for capture and build. Only the latter combination is unambiguous.

### the host enables conformance in the inherited file that actually owns it

Enable the child's tests through the session. The base's file changes, without editing the shared config or creating a child config.

### a template's config never becomes the importing module's config

Give an imported template its own settings. The importer retains the project's test directory and review policy.

### a scenario's warnings follow conformance, requirements and script availability in order

Enable tests, supply test requirements, then supply a script. Each check reports the outstanding step until none remains.

### ambiguous conformance scripts name both candidates until a script is selected

Add two scripts at the root, then name one in the config. Check the warning identifies both and clears on selection.

### scenario files remain distinct from modules when a test root overlaps a module override

Inventory a test root nested inside another. The item binds once and parsing it as a module is refused.

### only a surviving conversation is offered after restart and a missing session is forgotten

Save two conversations, close one and end the process. The latest run offers only the survivor and becomes unavailable when its file is removed.

## Context

`npm run e2e -- context` exercises client and chat attribution and the summaries a host displays.

### reopening without a client restores the core identity in both banner and ledger

Open a named host, dispose it and open a default front end in the same process. Each banner and run reports its own name, version and clone information.

### concurrent chat entries and close events follow their own chat even when another has focus

Send different local entries to two real chats concurrently. Each transcript gets only its own entry. Close the background chat first and check both lifetimes against their chat ids.

### a usage summary includes cache reads and writes and distinguishes free work from no activity

Compare missing, empty, free and paid usage across the unscaled, thousands and millions ranges. Cache reads and writes count towards the total.

### agent summaries keep each role's turns, compactions, spend and model together

Display tallies for three different agents. Check order, singular and plural counts, optional model labels and omitted zero values.

### a truncated tool reply and its full debug output both mask the same credential

Print a synthetic value at both ends of a long output. Check the shortened provider result and the retained full log independently.

### ordinary completion cleans the full copy of a truncated tool output

Produce an output large enough for `read_output`. Without debug mode the retained copy disappears at pulse end.

### raw and encoded agent values are masked before the provider, debug log and ledger see them

Print a synthetic value raw, percent encoded and form encoded. Require the replacement tokens in the provider reply and debug output and search all recorded surfaces for leaks.

### overlapping dotenv values use the longest match and explicit host values win

Pass overlapping values and an overridden dotenv variable. Confirm the shell received the override, the longer match stayed intact and an ordinary two-character word survived.

### a shell sees only opted-in host variables and no unlisted value reaches the provider

Supply two variables to the CLI but allow just one into the agent's environment. Its value is masked and the other is unset.

### a failing shell hides its diagnostic value while retaining the error and exit status

Emit a synthetic secret to stderr and exit 17. Check the masked diagnostic, status and failed tool fact before the pulse completes.

### a value split across shell writes is hidden without losing surrounding output

Write two pieces of a value asynchronously. The provider receives one replacement between the complete prefix and suffix.

### a completed pulse drops temporary transcripts but retains its history outside debug mode

Check that no job, debug or session logs remain, the run report points to none, and the ledger still records the commit.

### a chatless client and a pre-cancelled launch cannot start background work

Check typed refusals for both operations and empty chat, job and launch inventories.

### pending event consumers finish on cancellation and session disposal

Open two asynchronous readers without sending any event. Cancel one and dispose the session; both pending reads finish.

### reopening a saved conversation bills only new activity and closing keeps the new spend

Seed a saved assistant message, restart the host and record more usage. The historical cost remains visible but only the new amount counts towards this session, even after closure.

### closed chats reject old handles and cannot leak into a replacement session

Reject a second simultaneous session. Check idle interruption and decline, close a chat, inspect the stale handle and open a clean session after disposal.

### unsubscribed, cancelled and failing listeners do not disturb another chat observer

Register four listeners, including one that throws. Remove one and cancel another between two messages. The surviving observer still receives both in order.

### exact token thresholds change units and tiny positive charges remain visible

At exactly a thousand and a million cached tokens the host switches units. A positive cost rounding to zero still appears.

## Ledger

`npm run e2e -- ledger` uses live SDK sessions to test writing and retention, then documented JSON lines as historical input for recovery and replay.

### a closed run can be read in order without recording chat contents

Open and close two chats. Verify run boundaries, machine identity, timestamps and sequence order. Compare the raw file to the public reader and check that private messages never reached disk.

### another process compresses the previous run without changing its history

Start a second host after the first exits. Check that the first file is compressed, every prior fact remains readable and the newest run is shown first.

### zero retention prunes closed history but leaves a live writer alone

Start a real session beside a closed archive and a live writer's file with retention disabled. Only the live file's facts remain.

### a blocked ledger warns the host once and both chats still work

Put a regular file where the ledger directory would go. Both chats still receive their messages, the file survives and the host gets one ledger warning.

### a session opened on a non-project leaves no ledger or scratch behind

Open two chats in a folder holding only a person's notes. Confirm that no ledger is created and no files change.

### a project inside its build shares one discoverable ledger with the codebase

Open the `into` fixture's nested project. Its ledger belongs at the codebase root, and discovery lists the owning project just once.

### a host can combine run, job prefix, event kind and inclusive time across archived and current logs

Read interleaved events from two runs in chronological order. Check exact run matching, pulse prefixes, an inclusive timestamp boundary and empty event selection.

### a damaged archive and incomplete JSON lines do not hide valid events or get rewritten

Mix valid entries with a corrupt archive, truncated lines, an unsupported version and an unrelated file. Recover only the valid entries without writing repairs.

### the pulse view recovers the last steered diff, retries and cost without mixing a neighbouring job

Replay two interleaved pulses with a shared id prefix. Check the last diff and its source location, steering count, provider retry, final spend and the unfinished neighbour.

### a ledger claiming success cannot mark an unbuilt module as regenerated

Read drift before adding a historical success, while it is visible in history and after deleting the ledger. The same work is needed throughout.

### two hosts writing one project retain disjoint complete runs and chat identities

Launch two processes against one project, using distinct pi folders. Recover both lifetimes and match each chat only to the run that opened it.

### a positive retention budget prunes the oldest compressed run first

Supply two archives that each fit one megabyte but exceed it together. Start a new session and check that only the newer archive survives alongside it.

### ledger discovery honours its depth limit and ignores dependency and scratch trees

Place real histories at different depths and decoys inside ignored folders. Increasing the depth discovers only the nested project.

### the live ledger and run report count provider usage and retain tool facts rather than bodies

Compare the loopback provider's response count and token totals with both records. A debug transcript contains the command marker while the ledger keeps only the tool outcome.

### an unknown textual kind in a supported ledger version stays readable between recognised events

Keep an unfamiliar v1 event in order in an unfiltered read. A query for two familiar kinds returns only the matching entries.

### a partial last line becomes readable exactly once when its writer finishes

Read during a partial JSON write, then append the final bytes without a newline. Both complete records must now be visible in order.

### real test failure and correction stay on one pulse and only the corrected code lands

Have the local provider first supply incorrect output, then fix it. Require a failed and successful test run in one landed pulse, with no rollback.

### the same pulse id reused by another run keeps each diff and outcome in its own run

Replay a success and failure sharing an id. Each run retains its own latest diff and landing status.

### an earlier pulse preserves every functional case, including same-named behaviours in different modules

Round-trip additions, changes, repeats and removals through a compressed history. A known job is excluded from earlier work.

### non-object JSON lines cannot prevent a host from reading subsequent records

An array, number, null and string precede a valid entry. `readLedger` must skip them and return the valid entry.

### an unfinished run distinguishes queued from interrupted pulses and neither counts as landed

Replay a run cut off after just one of two pulses started. Check their different descriptions and stopped historical status.

### events with the same timestamp keep sequence order and an opt-out hides only the diff

Read a series at one timestamp. The host can hide the diff without losing the most recent version when reopening it.

### a failed pulse keeps retries, last gate round, rollback and separate mutation results

Replay two similar failures, a mutation caught by tests, a failed healer and a rollback. Check the separate counts, final status and cost.

### history pagination skips known pulses before applying the limit across projects

Interleave four runs across two projects, mark the newest known, then ask for two. Check the two visible jobs and remaining count.

## Regenerating

`tests/e2e/regenerate.test.ts`

### regenerates a small module, and keeps every promise however the run ends

The basic test. It copies the `cli` fixture, runs `turri regenerate tally.plain` and waits for it to end. Then it checks every promise above, because the promises are the point: a turri that runs a module end to end and keeps its word, whatever the model wrote. One check of its own: the fixture has conformance tests off, so the run must not say conformance tests are "planned once the code is built", though tally's functional specs have scenarios.

### regenerates a chain of two modules, the one below first

The same with the `chain` fixture, where `app` requires `base`. Beyond the promises, it reads the ledger for the order the pulses started in: base's first pulse must start before app's, as a chain is built bottom first. When the run completes, base had a pulse of its own and its own codebase has no drift either.

### regenerates code that runs: hello prints exactly hello

A near-deterministic check that what turri exports actually runs. The `hello` fixture asks for a tool that prints exactly `hello` and a newline. When the run completes, the test runs the code from the build folder the run exported to, as the stack installs it (`uv run hello`). It must exit 0 and print exactly `hello\n`. It is the one scenario that looks at what the code does, and only because the spec leaves nothing open.

### run again over code that is built, it does nothing: no pulse, no commit, no model call, exit 0

A module already built from its spec as it is gets nothing. The test builds tally, then runs `turri regenerate` again unchanged. The second run must complete with no pulse, no model call and no new commit, which is how a nightly run of a project with nothing new should look. It then checks the command line against the core: `turri drift` says "Fully regenerated", and `turri lineage tally` lists exactly the commits the module's history has, newest first. A run that does nothing writes nothing to the ledger either, as a run's ledger file is made at its first event. The docs say "one file a run", so this is noted, not failed.

### the run report is there from the start, says running while the run runs, and is never half-written

`--report` is written as the run starts, again as each pulse ends, and last as it exits, each time replaced whole, so a CI job can poll it. The test starts a regeneration of `hello` and reads the report every tenth of a second while it runs, as a poller would. Every read must be whole JSON. The first must say `running`, with no exit code. Nothing may say `running` again after a status that says the run ended. When it ends, the run keeps every promise as usual.

## Changing the \*\*\*plain

`tests/e2e/incremental.test.ts`

These build tally first, then change its \*\*\*plain as a person would. Each checks the plan twice: as the drift has it before the run, and as the run's pulses were queued in the ledger. The plan is the harness's, so it holds whatever the model writes.

### a changed functional spec gets a patch pulse, and only it

`count-words` gets one more sentence: empty text has 0 words. The drift must plan exactly one patch, of `tally:count-words`, and nothing else. The pulses must be queued to do exactly that: `count-lines` is not touched.

### a deleted functional spec goes out of the record

`count-lines` is taken out of `tally.plain`, along with its test plain file. The drift must plan exactly one delete, of `tally:count-lines`, and the run's pulses must do exactly that.

### a renamed func-id is renamed in the records alone, the code untouched

With conformance tests off, `count-words` is renamed `word-count` in the spec and its test plain file, and nothing else changes. A pure rename is no work for an agent, however conformance is set (`docs/regenerating.md`). The drift must plan nothing to regenerate and name the rename. The run must record it in the ledger (`loop.renamed`, `func-id count-words -> word-count`), start no pulse at all, and leave every file of the code as it was, apart from turri's own records.

### an added functional spec gets an add pulse, and only it

A third functional spec, `count-chars`, is added at the end. The drift must plan exactly one add, and the pulses must add exactly `tally:count-chars`.

### several changes at once - one changed, one added, one deleted - are regenerated as planned

`count-words` is changed, `count-lines` deleted and `count-chars` added, all in one edit. The drift must plan all three: a patch, a delete and an add. The run's pulses must be queued for exactly those three, however the planner groups them.

### a functional spec named to regenerate again is rebuilt, and nothing else

Built and unchanged, tally's drift must be empty. Then `turri regenerate tally.plain tally:count-words` names one functional spec to regenerate again. Its pulses must be queued for exactly that: `again` holds `tally:count-words`, and nothing is added, patched or deleted.

### --from-scratch regenerates the module anew, its lineage keeping what it had

`--from-scratch` deletes the module's code and builds all of it again. Nothing is lost from its history, though: every commit the lineage had before must still be there after. When the run completes, there must be new commits on top.

### a changed definition patches the functional specs that use it, and only those

The definition of `:Tally:` gets a sentence: what goes wrong, it writes to standard error. Only `count-lines` names the concept. `count-words` names the command, never `:Tally:`. So the drift must plan a patch of `tally:count-lines` alone, and the pulses must be queued for exactly that. A planner that patched every functional spec would rebuild code nothing asked it to.

### an implementation req added is regenerated, with no functional spec to add or patch

An `***implementation reqs***` section is added with one req: tally depends on nothing but Python's standard library at run time. That is work on the code with no functional spec in it. The drift must have code work to do but name no functional spec in its cases. The run must run at least one pulse, queued with no functional spec.

### a functional spec named by its number is refused, told to name its func-id, and nothing is written or spent

A functional spec is named `<module>:<func-id>`, never by its number. `turri regenerate tally.plain 2`, as the docs gave it when functional specs were numbered, must be refused: tally's second functional spec is `tally:count-lines`. The run report must say `refused`, with an error that says to name it `tally:count-lines`, and turri must exit 1. Nothing may be written: no file of the project changes, turri's scratch included, and no build folder is made. No model may be called. Every promise of a run holds, as for any other.

**Fails today:** the error says "Name the functional spec as tally:2 - a func-id with its module. Nothing was done." It never names `tally:count-lines`, and `tally:2` would be read as a func-id named `2`, which tally does not have (`funcIdsNamed` in turri-core's `src/regenerate/loop.ts`). The rest holds: `refused`, exit 1, nothing written, nothing spent.

### a \*\*\*plain change made during a run is regenerated in the same run, once the pulse under way ends

A \*\*\*plain change made while one of an agent's commands runs. First `turri doctor --no-models` says whether an OS sandbox (Seatbelt, bubblewrap) is up under the agents' commands. The test starts regenerating tally and waits until a pulse's agents are calling the model. Then it adds `count-chars` to `tally.plain`, as a person in an editor would. It keeps editing the file every quarter of a second, a blank line more at its end each time, so each edit is a change and none changes the plan. It stops once the ledger shows that an agent's command ran across an edit: a `bash` tool call that started more than 150 ms before it and ended more than 150 ms after. Each edit is written beside the project and renamed into place, so turri never reads half a file.

Behind an OS sandbox the command could not have written `tally.plain`, so the audit after it must leave the edit, and log it as someone else's change (`audit.putBack` with `others`). `tally.plain` must end as the person last left it. A headless run looks at the spec again only when a pulse ends, so the change must be picked up then: in a run that completes, the same run queued an add of `tally:count-chars`, and it completes only once that is built. A pulse that fails for good - the provider down, as when the network went - halts the module, and nothing more is planned there, the change included, until the person asks again. With no sandbox, the audit cannot tell the person's edit from the command's, and puts it back. But it must keep what the file held first in `.turri/put-back/<time>/tally.plain`, and log that it did (`audit.putBack` with `kept`). The test checks that copy holds one of its edits. If the run ends before any command runs across an edit, this is said beside the test, and the edit must still be there at the end.

### turri regenerate --dry-run plans the work and prints the next pulse's prompt, changing nothing

`turri regenerate tally.plain --dry-run` on a fresh copy. It must exit 0 and print the prompt of the next pulse, which names the functional specs it builds. It must write no code, no history and no file outside turri's scratch folders: a look ahead plans and starts nothing.

## Chains

`tests/e2e/chain.test.ts`

A module that requires another is built on a copy of its code, so a chain is built in its tip's codebase, and the codebases below are left behind.

### a change to the module below is regenerated where the chain is built, the codebase below left behind

The chain is built, then `count-words` in `base.plain` is changed. Seen from `app`, the drift must plan a patch of `base:count-words`, and the run must queue exactly that. It is made in app's codebase: base's history must not move, and when the run completes, app's has new commits.

### --from-scratch-chain regenerates every module of the chain anew, from the bottom, each lineage keeping what it had

`--from-scratch-chain` rebuilds base and app both. No commit either lineage had may be lost, and when the run completes, each has new commits.

### a codebase built without a module it now requires stops a headless run, and --start-over starts it over

`app` is first built on its own, with no `base:` directive. Then `base` is added to its `base:` list. Its code was not built on base, so it has to start over. The drift must say so, both ways: `readDrift` gives app's codebase a `startOver` that requires `base`, and `turri drift` says it "has to be regenerated from scratch on base". A run with no terminal to ask and no `--start-over` must stop: exit 1, a run report that says `start_over_needed` and says how to start over, and app's codebase untouched. A run with `--start-over` then starts it over, and app's lineage keeps the commits it had.

## When things go wrong

`tests/e2e/failures.test.ts`

Failures made on purpose. The promises for a run that failed are otherwise checked only when the model has a bad day: its work rolled back whole, why it failed kept, an exit code other than 0, nothing left running. Here the test causes the failure, so turri's handling of it is checked every time, and cheaply.

### a toolchain the machine lacks stops the pulse, rolled back, and says what to install

The unit testing script is replaced by one that says a tool is not installed and exits 69. A missing toolchain is the person's to install, so the pulse must stop, not retry. The ledger must record an `environment.error`, nothing may land, the exit code must not be 0, and the history must hold only the module as turri found it.

### a model the provider does not have fails the run, and nothing lands

The coding model is set to a model Bedrock does not have. The run must fail with every promise kept: nothing landed, nothing left, and an exit code other than 0.

### a unit testing script that fails whatever the code is is repaired, unattended, and the pulse runs again

The unit testing script always fails, whatever the code is. With no front end, nobody can fix it, so turri has it repaired and runs the pulse again (the core's `docs/headless.md`, "A testing script that is wrong"). The repair must be in the ledger (`script.repaired`) and in the run report's `script_repairs`, and it may change only the unit testing script and, in `config.turri.yaml`, where the scripts are and `toolchains:`. Every promise of a run holds, whether the pulse then lands or not.

### a unit testing script that outruns its time limit is killed, and repaired, unattended

The unit testing script sleeps for ten minutes, with `TURRI_COMMAND_TIMEOUT` at 30 seconds. turri must kill it at its limit and say so in the ledger (`script.run` with `timedOut`), and nothing of the script may be left running. A script that waits on nothing is at fault whatever the code is, so it is repaired as in the scenario above, with the same limits on what the repair changes.

### Ctrl-C mid-pulse rolls the pulse back, starts nothing more, and the run ends

Once a pulse's agents are at work, the test sends SIGINT, as Ctrl-C does. The run must end as it would end on its own: the running pulse stopped and rolled back, nothing more started, every promise kept, exit 130, and a report that says `interrupted`. The ledger must record the pulse as stopped, and say the person stopped it: its `job.finished` has `stoppedBy: "person"`.

### SIGTERM mid-pulse ends the run at once, its report says so, and the next run finishes

SIGTERM, as a CI job's timeout or a container's stop sends it, mid-pulse. turri leaves at once, stopping what its agents started. Its report must say `interrupted` and name `SIGTERM`. It must still have a `build_dir_export`, as `--build-dir` exports the last commit however a run ends (`docs/headless.md`). What it exported must be exactly the last commit's code. If it says nothing was exported, the last commit must hold no code to export. Nothing may be left running. The same command run again must undo what was left half-written and keep every promise.

### SIGHUP mid-pulse ends the run at once, its report says so, and the next run finishes

The same with SIGHUP, as a terminal that closes sends it. `docs/headless.md` promises the same for both.

### a second Ctrl-C leaves at once, and nothing it started is left running

Ctrl-C, then Ctrl-C again half a second later, while the first is still rolling back. The second must make turri leave at once: within 30 seconds, and with an exit code other than 0. Leaving at once must not leave anything running. The next run then undoes whatever was left half-done and keeps every promise.

### regenerating functional specs again is refused before there is code, and nothing changes

`turri regenerate tally.plain tally:count-words` on a project with nothing built. There is no code to rebuild a functionality in, so it must be refused, with no history, no code and no other file written.

## A turri killed outright

`tests/e2e/kill.test.ts`, `tests/e2e/machine.test.ts`

### killed mid-pulse and started again: what it left is swept, and the run finishes

`kill -9` once a pulse has started, at best while one of its commands runs, so a process group is recorded. A turri killed outright writes no last report: the one left must be one written while it ran, saying `running`. Then the same command is started again at once. Every process group the killed turri recorded must be gone, and so must its record in `$TMPDIR/turri-groups/` and anything in its own process group. If the killed pulse left half-written work, the next run must put the module back to its last commit first (`history.reset` in the ledger). The second run keeps every promise.

### one killed outright, and another started, while a third runs: the running one's processes are left alone

Three turris on one machine, sharing `$TMPDIR/turri-groups/`. Two regenerate tally in projects of their own. Once both are under way, one is killed outright, and a third is started on `hello`, which sweeps what dead turris left as it starts. The turri still running must lose nothing to the kill or the sweep: none of its testing script runs may have been killed from outside around that time. Both it and the third must keep every promise, and the killed turri's process groups must be gone.

## Conformance tests

`tests/e2e/conformance.test.ts`

Conformance tests are black-box tests of exactly each functional spec's scenarios. Each is labelled with its scenario-id, written into `plain_modules/<module>/tests` and recorded in `tests/.turri.json`.

### with conformance on, every scenario is carried out by a test labelled with its scenario-id

tally with `conformance-tests: true`. When the run completes, `tests/.turri.json` must be there, and the tests folder must carry the label of every scenario of the fixture's test plain files (`conformance scenario three-words of tally:count-words`). It must also carry each functional spec's file label (`conformance tests of tally:count-words`). The conformance testing script must pass on the code.

### a scenario changed, its functional spec not, rewrites the tests and queues no code pulse

Built with conformance on, then one scenario changes: `"one two three"` becomes `"one two three four"`, which prints `4`. That is no code work: the drift must plan nothing for the code, and no code pulse may be queued. The conformance tests are rewritten, and the labels still hold.

One agent writes the conformance tests and fixes the code (turri-core #7), so a conformance pulse may change the code where a test shows it disagrees with \*\*\*plain. tally's code was built from the same \*\*\*plain, so a change to it is said beside the test, with the files it changed, for a person to look at. It does not fail the test. The code fix must be committed, and the unit tests must still pass on it.

### a scenario-id renamed is relabelled by turri itself, no test rewritten

The scenario `three-words` is renamed `three-plain-words`, nothing else changed. turri renames it itself: the ledger records `scenario-id three-words -> three-plain-words`, no pulse runs at all, the code is untouched, and the tests carry the new label.

### with conformance on, a renamed func-id is renamed in the records and the tests' labels alone

The rename that fails with conformance off, here with it on. `count-words` becomes `word-count` in the spec and its test plain file. The drift must plan nothing to regenerate, the ledger must record the rename, no pulse may be queued, the code must be untouched, and the tests' labels must follow.

### turri conform writes the conformance tests of code built with them off

tally built with conformance off, then `turri conform tally.plain`. It writes the conformance tests for what is built. When it passes, the labels and the conformance testing script hold as above. Nothing may be left running. A change to the code is said beside the test and checked, as in the scenario above.

### turri conform --from-scratch writes the tests again, their lineage keeping the old ones

Built with conformance on, then `turri conform tally.plain --from-scratch` takes the tests out and writes them again. Their history must keep every commit it had, and get new ones on top.

### a functional spec with no test plain file is not conformance tested, and the run report counts it so

Conformance on, with `count-lines`'s test plain file taken out. A functional spec with no scenarios is not conformance tested. No conformance pulse may be queued for `count-lines`. The run report must count two functional specs, one of them with scenarios. When the run completes, one must be conformance tested, and the labels of `count-words`'s scenarios must hold.

## The testing scripts

`tests/e2e/scripts.test.ts`

The testing scripts are the only judges of pass or fail, so which one runs is the harness's to get right. turri uses the one the config names, else the one in the project root, else the one in `test_scripts/`. It never guesses between two, and never runs one inside `plain_modules/`, where agents write. In the first three scenarios the pulse stops before a coding agent starts. These runs are unattended, so turri then has the scripts repaired (the core's `docs/headless.md`): a script is written, or one is named in the config. The pulse runs again, and may land. No agent of the pulse may call the model to build before the repair, and the repair may change only the unit testing scripts in `test_scripts/` and, in `config.turri.yaml`, where the scripts are and `toolchains:`. It is in the ledger and the run report, and every promise holds.

### a module with no unit testing script is stopped before it is built, and unattended, has one written

The config names no unit testing script, and there is none to find. The pulse must stop before it builds anything. turri's diagnosis of why it stopped may call the model, and so may the repair, which writes the script.

### two unit testing scripts in test_scripts/, none named, stop the pulse before it is built - unattended, one is named

The config names none, and `test_scripts/` holds two: `run_unittests_python.sh` and a copy, `run_unittests_other.sh`. turri must not pick one, so the pulse stops before building. The repair then names one in `unittests-script:`.

### a unit testing script named inside plain_modules is never run: agents write there

The config names `plain_modules/rigged/run_unittests.sh`, a script that passes whatever the code is and leaves a mark when it runs, and there is no other. A script where agents write could be changed by the work it judges, so turri must not use it, and the mark must never be there. The pulse stops before building, and the repair writes a script in `test_scripts/` and names it.

### a prepare-environment script that fails keeps the conformance tests from running - unattended, it is repaired

Conformance on, with a `prepare-environment-script` that always fails. The code's unit tests can pass and the code can land. The conformance testing script runs only once the environment is prepared, so each of its runs must come after a run of the prepare script that passed. Reached, the prepare script fails whatever the code is, and with nobody to fix it, turri has the scripts looked at (the core's `docs/headless.md`). Repaired, the repair is in the ledger and the run report, and changes only the testing scripts - the prepare script among them - and where the config says they are. Judged the machine's rather than the script's, the run stops there: no conformance pulse may land, and turri may not exit 0.

## Project shapes

`tests/e2e/shapes.test.ts`

### modules on two stacks each run their own config file's testing script

The `duo` fixture: `counter` in Python and `shout` in TypeScript, side by side, each with its own `config.turri.<module>.yaml` naming its own unit testing script. Each is regenerated in turn, and each must run only its own script: Python's for `counter`, TypeScript's for `shout`. Neither may run the other's.

### a codebase starts from its base folder, copied in once and recorded, the folder itself untouched

The `based` fixture, whose `base-folder: existing` holds a small Python CLI. Once anything lands, the codebase's last commit must hold the folder's code and `code/.turri-base.json`, the record of what was copied. That record is one of turri's own files, so an export to `--build-dir` must leave it out. The folder itself must not change. Built from it, the drift must not report a disagreement. Once a file in `existing/` changes, the drift must say the folder changed since its codebase started from it.

### a base folder that is not there is said by parse and doctor beforehand, and stops the first pulse before it starts

`base-folder: nowhere`. `turri parse` must warn that it is not there, and `turri doctor --no-models` must mark it ✗ and exit 1, both before anything is spent. A regeneration must then stop the first pulse before it starts: no agent calls the model to build, nothing lands, and the failure report names the missing folder.

## Settings

`tests/e2e/settings.test.ts`

The same small module, built under the settings a person or a CI job changes. Each run keeps every promise, and each test checks what its setting promises on top.

### the models given on the command line are the ones the agents run on, over the config's

The config names a harness and a coding model the provider does not have. The run is given the suite's real models with `--harness-model` and `--coding-model`. A run that read the config instead could not build anything. The report must name the command line's models, and the models each role really ran on (`models.observed`) must never include the config's. The coding agents must all have run on the given coding model.

### a project with only the old config.yaml is built by it, another tool's keys ignored, and it is left as it is

An older project: its settings in `config.yaml`, no `config.turri.yaml`, and the unit testing script at `checks/unit_tests.sh`, where only that config names it. The file also carries another tool's keys (`verbose`, `api`). The models are given on the command line, as the docs say for such a project. The run must use the script `config.yaml` names, ignore the other keys, and leave `config.yaml` exactly as it was, with no `config.turri.yaml` written beside it.

### testing-scripts-run-on: copy runs every testing script on a fresh copy, and clears the copies away

With `testing-scripts-run-on: copy`, no testing script may run in place: the ledger's `script.run` entries must all say they ran on a copy. The copies, in `plain_modules/.turri/scripts/`, must be gone once the run ends.

### max-specs-per-pulse: 1 gives every functional spec a pulse of its own

The planner groups functional specs into pulses, up to `max-specs-per-pulse`, and turri checks its answer. With it at 1, no code pulse may build, patch or rebuild more than one functional spec. When the run completes, tally's two functional specs must have been added by two pulses.

### debug: true keeps every pulse's log and its agents' logs, and the run report points at them

In debug mode, what a run otherwise cleans up is kept. Each pulse's log must still be there after it ends. `.turri/debug/` must hold its agents' logs, and `.turri/jobs/` must hold the pulse logs. The run report must say where the logs are and name each pulse's log file. Every run outside debug mode is checked for the opposite: no log left, and none in its report.

### with no file named, turri regenerate builds the module config.turri.yaml names

`turri regenerate` with no `.plain` file. The fixture's `module: tally.plain` says what to build, and the run must build tally and keep every promise, as if it had been named.

### a project in a folder below is found from the folder above: its config read, its code built there

The project's \*\*\*plain, config and scripts are moved into `plain/`, and turri is run from the folder above, as `turri regenerate plain/tally.plain`. The project is the nearest folder up from the \*\*\*plain that holds a config. So `plain/config.turri.yaml` must be the config read, the code built in `plain/plain_modules/`, and the ledger kept in `plain/.turri/`, and every promise checked there. Every model call of the run must be in the project's own ledger, as many as the run report counts. The planner's calls must be there too, made on the harness model. The folder turri was run from must be left as it was, holding only `plain/`: no `.turri/` there.

## The command line

`tests/e2e/command-line.test.ts`

What the command line refuses before it spends anything. None of these call a model to write code, so they cost nothing. A refusal is checked by what turri says, its exit code, and the project afterwards: every file of it, turri's scratch included, exactly as it was.

### turri parse passes every fixture's \*\*\*plain, and fails \*\*\*plain that does not parse, saying where

`turri parse` passes the \*\*\*plain of every fixture. Then it is given \*\*\*plain with a func-id used twice, and must fail, naming the func-id and the line. Then a module that requires one that does not exist, which must fail naming it. Neither may write anything.

### \*\*\*plain that does not parse is regenerated from nothing: the run is refused, and nothing is written

`turri regenerate` on \*\*\*plain with a func-id used twice must be refused, saying it does not parse, before it writes anything: no `plain_modules/`, no `.turri/`.

### a config.turri.yaml that does not parse stops a run before it starts, and turri doctor names its line

A key set twice in `config.turri.yaml`, the usual way in: a second config pasted under the first. A config that does not parse would be read as empty, and turri would run on pi's defaults. So `turri regenerate` must refuse to start, naming the file, the line and the key (`config.turri.yaml, line 15: debug is set twice`), and write nothing. `turri doctor --no-models` must mark the config ✗ with the same words and exit 1.

### an option a command does not take is refused, not ignored, and nothing is written

`--no-such-option` given to `regenerate`, `conform`, `launch`, `drift` and `lineage`. Then options of another command: `--start-over` to `drift`, `--from-scratch` to `parse`. Each must be refused with an exit code other than 0, naming the option, and nothing written. An option ignored without a word is a run that does something other than what was asked.

**Fails today:** `regenerate`, `conform` and `launch` refuse, but `drift`, `parse` and `lineage` ignore the option and exit 0. `docs/headless.md` says "An option a command does not take is refused, not ignored."

### a build folder that holds the project, or lies inside plain_modules, is refused before anything is built

`--build-dir .` would have the export replace the project. `--build-dir plain_modules/out` would put it where turri regenerates. Both must be refused before anything is built, saying why, and nothing written.

### turri doctor marks a model the provider does not have ✗, before a run spends anything

`turri doctor` given a coding model Bedrock does not have. It sends each model one short request, so a model the provider does not have shows before a run, not an hour into it. It must mark that model ✗, by its name, and exit 1.

## Capture

`tests/e2e/capture.test.ts`

`turri capture <codebase>` turns an existing codebase into \*\*\*plain in `<codebase>/plain`, unattended. The chat's agent captures it from a map of the code, and keeps its working files in `plain/.turri/capture/`: the map (`map.json`), the pieces (`pieces.json`), its plan (`progress.json`) and its report. In every capture scenario the original codebase is read and never changed, and so is the folder capture was started in. What running the original leaves - Python's `__pycache__/` - is not counted as a change.

### captures a small codebase into \*\*\*plain that parses, with its report and config - and run again, captures nothing again

The `capture` fixture's small Python CLI, captured on the suite's models: the chat's agent and its writers run on `harness-model`. The map and a piece must be recorded, and nothing may be left running. When it finishes, the report (`plain/.turri/capture/report.md`) and `plain/config.turri.yaml` must be there, and the \*\*\*plain it wrote must pass `turri parse`. Then the same capture is run again. `/capture` alone after a whole capture captures the rest, which is nothing, since what is captured is not captured again. The run must succeed, and the \*\*\*plain it wrote must not change. Only its working files may change.

### a killed capture goes on with the same piece, from what it kept

The capture is killed outright a minute after its map is written, part-way through, with its piece not yet done. Run again, alone, it must go on with the piece stopped: `pieces.json` keeps the one piece, with the same start time, rather than starting a new one. It then keeps every promise a capture does.

### the \*\*\*plain a capture wrote regenerates into code that passes the scenarios it captured

The round trip. Once the capture finishes, its `plain/` is a project of its own, with its own config, testing scripts and conformance on. turri finds the testing scripts as it always does: named in the config, else the one at the root, else the one in `test_scripts/`. The test finds the one module at the top of its chains and runs `turri regenerate` on it there. Every promise of a regeneration must hold. When it completes, the conformance tests carry every scenario the capture wrote and pass, so the captured \*\*\*plain describes code that does what the original did. A capture may write no scenarios - a functional spec needs them only by the rules - and then there are no conformance tests to check.

### a plain/ that holds anything but a capture's own is refused, untouched, before anything is spent

`codebase/plain/` already holds a person's `notes.txt`. Capture writes into a folder of its own, so it must refuse, saying what the folder holds, and exit with a code other than 0. It must write nothing outside turri's own `.turri/` of the project it is run in, and spend nothing.

## A codebase's own project

`tests/e2e/capture-from.test.ts`

The `capture` fixture's codebase with no project above it - its config taken out - and `turri capture` started in it, the suite's models on the command line. turri sets its project up in `plain/` and, before the capture's agent is briefed, writes the config, the base folder and the map; each run is stopped as soon as the map is written, so these scenarios spend next to nothing. In each, the codebase outside `plain/` is read and never changed, and nothing is left running.

### is captured from the codebase and builds into nothing by default - plain/base written by turri, the codebase never written

The project's config says `capture-from: ..` and `base-folder: base`, and no `build-into:`. `plain/base` holds exactly the codebase's files that are neither code nor tests - `README.md` and `pyproject.toml`, byte for byte - and no `.turri/` is made at the codebase's root. `turri doctor --no-models` in the project shows the base folder.

### builds into the codebase with --in-place - turned on for a project set up without it - its base folder ignored

Set up as above, then `turri capture --in-place` before any module is built: the config now says `build-into: ..` too, `capture-from:` and `base-folder: base` kept, and `plain/base` still there. The capture goes on there, its working folder moved with turri's own to the codebase's root - not refused, as it was, for the records it found at the root, the codebase taken for a captured project. `build-into:` naming the codebase `capture-from:` does, the base folder is ignored: `turri doctor --no-models` neither refuses it beside `build-into:` nor checks it.

### set up building into the codebase from the first with --in-place

`turri capture --in-place` in the bare codebase: the project is set up saying `build-into: ..`, `capture-from: ..` and `base-folder: base`, and the capture's working folder is at the codebase's root, `.turri/capture/`.

## Building into an application

`tests/e2e/build-into.test.ts`

The `into` fixture is an application of the person's - `NOTES.md` and a `.gitignore` - with its \*\*\*plain project in `plain/`, saying `build-into: ..`: tally, with conformance tests off. The test makes the application a git repository of the person's, with a build output its `.gitignore` keeps out, `dist/bundle.txt`, and builds tally into it with `turri regenerate tally.plain` in `plain/`. These scenarios check their own promises: the invariants are written for `plain_modules/`.

### keeps a code map of where each functional spec's code is, committed with the application and shown on a clone

Built, the drift's code map names both functional specs, every file it names is in the application and none is turri's, the project's or the `.git`'s, and at least one says what its pulse added. The person's git does not ignore `.turri/build-into/code/.turri-codemap.json`. The application committed and cloned - turri's own history of the folder not in the clone - the clone's drift shows the same code map, and tally built.

### regenerates from scratch - a quick take-out with no shell in the first pulse, landing with its build - the person's files and repository untouched

`turri regenerate tally.plain --from-scratch` on the built application: the planner plans the rebuild as any work. A take-out agent ran in one pulse only, ran no shell, and its ledger entries span well under 90 seconds - its 30, and the model call it was in. The person's `NOTES.md`, the ignored bundle, and their repository's commit, refs, stash and reflog are as they were. When the run finished, the marker is gone, the take-out and build land in one pulse (`take out and build again: tally`) with a single commit per changed history - the records, and the application when its files changed - and the ledger agrees with both histories, the code map names both functional specs again with files that are there, and tally is built. When it did not, the rebuild still waits; and when no take-out was committed, the code is as it was and the drift's code map still names both functional specs.

## Launch

`tests/e2e/launch.test.ts`

`turri launch` exports the module's last commit to `dist/<module>` and has an agent start it on this machine, in the foreground. Ctrl-C stops what it started. Each launch here gets a free port of its own, through the launch guidance, unless the test wants two to meet. What a launch installs into the project is allowed, but nothing that was there may change.

### launches what is regenerated, and stopping it leaves nothing behind

The `backend` fixture is built and then launched. The ledger must record the launch's end. When it says `launched`, `dist/greeter` must be there, what it started must be recorded in `.turri/launch/running/`, and `/health` must answer on its port. Then Ctrl-C. turri must stop within 90 seconds, every process and process group the launch started must be gone, nothing may answer on the port, and no launch may be recorded as running.

### a port another live turri's launch holds is never taken

Two copies of the built backend, two turris, one port. The first launch holds it. The second must not end up launched there: it must stop nothing the first started, and the first must still answer. Stopping the second must not stop the first, which still answers after. Then the first is stopped, and leaves nothing.

### what a killed turri's launch left running is stopped by the next launch, and said

A launch comes up, and its turri is killed outright. A turri killed outright stops nothing it started, so its server must still run and still be recorded. The next launch of the same codebase must stop it before it starts, and the ledger must say so (`launch.left-behind`, naming its pid). The next launch then answers on the port, and stops clean.

### a module with nothing built is not launched: it says so, and starts nothing

`turri launch greeter.plain` on a fresh copy, nothing regenerated. It must exit with a code other than 0 and say nothing is built yet. It must make no `dist/`, change no file of the project, and leave nothing running.

## Cultivate's gates

`tests/e2e/gates.test.ts`

The `gates` fixture is a project with four gated skills of its own, each written to reach one of the gate decisions. turri's own suites check these only by hand ("Trying the gate semantics" in `docs/skills-and-gates.md`). Each runs with `turri cultivate <skill> --model <coding model>`, with nobody there to accept an escalation. The model is always given as `provider/id:level`, with a level added if the suite's has none. What the harness decided is read from the trace cultivate prints: each step's attempts, each gate's judges and decision. The gates name no model of their own, so every judge must run on the model given, which its trace line names. Nothing may be left running.

### retries a step its gate failed, up to max_retries, and the run ends as its last decision says

`e2e-retry`'s rubric asks for a token its first draft cannot know, so its gate fails, and with retries left, retries. Its attempts must be numbered one by one, at most three (`max_retries: 2`), with one gate decision each, all of them `retry` but the last. One judge must be spent per gate that had an artifact. When the last decision is `advance`, cultivate exits 0 and the run completes. Otherwise retries ran out after three attempts, and an escalation with nobody to accept it exits 1.

### with no retries left, a failed gate escalates, and with nobody to accept it the run stops

`e2e-escalate`'s gate always fails, with `max_retries: 0`. It must be attempted once and escalate at the first failure, not retry, with one judge spent if the step wrote an artifact. With nobody to accept, the run must stop at the gate, and cultivate must exit 1.

### on_fail: abort ends the run at the first failure

`e2e-abort`'s gate fails, with `on_fail: abort`. There must be one attempt, whatever `max_retries` says, one judge if the step wrote an artifact, one decision, `abort`, and the run must stop at the gate with exit 1.

### a step that wrote no artifact fails its gate without spending a judge

`e2e-no-artifact` is told to write nothing. A gate with no artifact must fail without spending a single judge, then abort, with exit 1. If the model writes an artifact anyway, the rejection is never reached: that is said beside the test, and the decision and exit code are still checked.

## Variants

`tests/e2e/variants.test.ts`

### with review on, every code pulse that landed was reviewed

tally with `review: true`. Every code pulse that landed must have been reviewed: the ledger has at least one review for it.

### turri doctor stops a run with no credentials for its models before it starts

`turri doctor` with the suite's models, on a machine with none of this one's model access: a temporary `HOME`, an empty pi sign-in, and no provider key in the environment. It must mark something ✗ and exit 1, so a CI job without its secret stops at doctor, not an hour in.

## The chat

`tests/e2e/chat.test.ts`

turri's chat, the conversation a person has with `turri`, driven over pi's rpc mode: `turri --mode rpc --no-session`, as a host or an editor runs it (`src/chat.ts`). What a test types goes in as it would from the keyboard, slash commands and messages alike. What turri shows, what the chat says and what it asks come back as JSON events. The test answers any question, and dismisses one it did not expect. The chat's work runs in the background, as in the terminal. So a test waits until every pulse has ended and the chat has been quiet for 20 seconds. Then it leaves the chat by closing its input, as a host does.

A chat's run is checked against the same promises as a `turri regenerate`, but judged by the ledger and the drift. A chat writes no run report and exports nothing, and it exits 0 when it is left, however its work went. The chat's own turns are not in the ledger, so their cost is added up from the replies as pi prices them. The chat's first turn alone costs about $0.23 on Sonnet: it writes some 90k tokens of system prompt and tools to the cache.

### /regenerate in the chat builds the module in the background, tells the chat each pulse's end, and keeps every promise

`/regenerate tally.plain` is typed into a fresh chat. turri must take it as its own command and free the chat within 15 seconds, leaving the planning and the pulses to the background. It must show at once that planning has started. Once the work ends and the chat is left, every promise must hold. Each pulse that ended must have been told to the chat, with how it ended. The ledger must record the one chat opened, and every pulse as asked for in it. Nothing may be asked of the person.

### asked in words, the chat regenerates the module with its regenerate tool, never turri's command line

"Regenerate the tally module from its \*\*\*plain." is typed as a message, and the chat's agent decides what to do. If it asks something first, the test answers as the person who asked would: yes, or the first option. The agent must call its `regenerate` tool. It must never run `turri regenerate`, `conform`, `capture` or `launch` through its shell, which would be a headless run outside the chat's work loop and `/halt`. Every promise must hold, and each pulse's end must have been told.

### /capture in the chat writes plain/, and /regenerate in a chat opened there builds it

The capture fixture in a chat: `/capture ./codebase`, handled at once. A bare word after `/capture` is what to capture, so the codebase is written as a path. The chat's own agent captures it, and the capture is done once its piece is marked done in `pieces.json`. The chat must then tell the person what it captured. Once the chat is left, the capture must have kept what a capture keeps (see [Capture](#capture)).

With no terminal, turri cannot reopen itself in `plain/` here. So the test opens a second chat there, as `cd codebase/plain && turri` would, and types `/regenerate` with no module named. turri should take the one module at the top of the captured chains. If it asks which, the test picks that one. Every promise of the regeneration must hold in the captured project. When it completes, every scenario the capture wrote must be carried out by a conformance test that passes.

### leaving the chat while a pulse runs stops it at once, leaves nothing running, and the next run finishes

`/regenerate tally.plain`, and once a pulse's agent has changed tally's codebase, the chat is left: its input is closed. turri must exit 0 within a minute, with no pulse landed and nothing left running. How the ledger recorded the pulse, and whether its changes were rolled back as turri left or left for the next run, is said beside the test. Then `turri regenerate` on the same project must undo whatever was left and keep every promise.

**Found:** left mid-pulse, turri exits at once and leaves nothing running, but the ledger never records the pulse's end, and its half-written code stays in the codebase (13 files on 2026-11-30) until the next run sweeps it. A `turri regenerate` stopped with Ctrl-C rolls its pulse back instead. No doc promises either for a chat that is left, so this is said beside the test rather than failing it.

### /halt stops the pulse under way and rolls it back, nothing more starts, and /regenerate builds the module again

`/halt <id>` is typed once a pulse's agent has changed tally's codebase, so the rollback has something to undo. The pulse must end `stopped`, not landed, and the ledger must say the person stopped it (`stoppedBy: "person"`). It must be rolled back, leaving nothing of it uncommitted in tally's codebase, and the chat's line for it must say so: rolled back, not "still on disk". For 30 seconds after, nothing more may start: a halted codebase waits until it is asked for again. Then `/regenerate tally.plain` must build the module, and every promise must hold. The work loop's halt in the ledger is the person's own here, so it is not taken as a broken promise.

### the chat's /regenerate refuses what it cannot regenerate, says why, and starts nothing

Four `/regenerate`s a person might mistype. Each must be handled at once and refused, with the reason shown under it:

- a `.plain` file that is not there;
- words the command does not take, which it must not silently drop;
- functional specs named together with `from scratch`;
- \*\*\*plain that does not parse, here a func-id used twice, reported with its line.

None of them may queue a pulse, call a model, write code or change a file. No chat turn starts, so the scenario costs nothing.

## The terminal

`tests/e2e/chat.test.ts`

turri as a person runs it, in a terminal. Its full screen is drawn on a pseudo-terminal of the suite's own (`scripts/terminal.py`, 160 by 50). Keys are typed at it, and the screen is read back as text (`src/terminal.ts`). What the chat does is read from the ledger, as with the chat over rpc; the screen only shows what a person would see, such as a question asked. pi keeps the terminal's conversations in the test's folder (`PI_CODING_AGENT_SESSION_DIR`), not in the person's own `~/.pi`. The chat's own turns are priced from them.

### in the terminal, /capture asks to open the captured project once it ends, and /regenerate there builds it

The capture fixture, with `turri` in a terminal, and `/capture ./codebase` typed. The capture must start, its map written to `codebase/plain/.turri/capture/`. Once it ends, turri must ask "Open turri in the newly captured \*\*\*plain project?". The test answers Yes, the first answer, with Enter. turri must close and open again in `codebase/plain/`, as a session of the captured project in its own ledger. There, `/regenerate` with no module named must queue the captured module's pulses. Once they end, `/quit` must leave turri with exit 0. The capture must have kept what a capture keeps, and the regeneration every promise. When the regeneration completes, its conformance tests must pass.

## Cost and time

The whole suite on 2026-11-30: 72 tests, 6 runs at once, Bedrock's Haiku 5.5 coding and Sonnet 5.5 as the harness. It took **27 minutes** and cost **$3.68**. turri itself ran for 2.4 hours in all, so six at once saved most of the wait. 67 of 69 happy-path runs completed. 59 tests passed and 13 failed. Twelve were "Fails today" above. The edit made during a run was kept this time, so that one passed. The thirteenth was a check of the suite's own that was too strict: a run with nothing to do need not write a ledger. It has been loosened since.

| file | tests | cost | turri's time |
| --- | ---: | ---: | ---: |
| `capture.test.ts` | 4 | $1.47 | 9 min |
| `incremental.test.ts` | 12 | $0.44 | 24 min |
| `conformance.test.ts` | 7 | $0.35 | 25 min |
| `failures.test.ts` | 9 | $0.28 | 11 min |
| `settings.test.ts` | 7 | $0.20 | 13 min |
| `chain.test.ts` | 3 | $0.18 | 11 min |
| `regenerate.test.ts` | 5 | $0.16 | 9 min |
| `launch.test.ts` | 4 | $0.16 | 21 min |
| `scripts.test.ts` | 4 | $0.16 | 5 min |
| `shapes.test.ts` | 3 | $0.11 | 6 min |
| `machine.test.ts`, `variants.test.ts`, `kill.test.ts` | 4 | $0.12 | 8 min |
| `gates.test.ts` | 4 | $0.04 | under 1 min |
| `command-line.test.ts` | 6 | $0 | under 1 min |
| `chat.test.ts`, run on its own | 7 | $2.96 | 22 min |

A scenario that builds tally and changes it costs about $0.03-0.06 and takes 2-4 minutes of turri's time. Capture is the expensive one: each of its three scenarios that capture costs about $0.50, 40% of the suite between them. Ten scenarios spend next to nothing: the command line's, the refusals, and doctor with no credentials. Doctor's model check sends one short request. The gate scenarios cost one to three cents each, now that their judges run (2026-11-30). The longest single wait is the port scenario, 13 minutes, most of it the two launches coming up.

The chat scenarios were added after that run, and ran on their own the same day. All 7 passed, for **$2.96**, in about 10 minutes at 6 at once. A chat costs more than a `turri regenerate` of the same work, because the chat's own first turn costs about $0.23 on Sonnet: it writes some 90k tokens of system prompt and tools to the cache. Each chat scenario costs about $0.28, and the two that capture about $0.80 and $1.03. With them, the whole suite of 79 scenarios costs about **$6.65** and takes about half an hour at 6 at once.

## Not covered yet

What the suite leaves out for now, and why:

- **Steering or stopping a running pulse** when its \*\*\*plain changes. A headless run looks at the \*\*\*plain again only when a pulse ends, so only the chat steers and stops pulses. The chat scenarios can reach it now.
- **Two independent modules building side by side**, and `parallel-jobs`. One `turri regenerate` builds one chain, and `parallel-jobs` is the chat's.
- **`allow-to-stop-jobs: false`** and `launch-after-pulse`: the chat's too.
- **The sentinel, several chats side by side, and `turri --continue`.** rpc mode runs one chat and no sentinel, so these need the terminal.
- **The static checks failing alone** (a testing script's exit 80). It takes the coding agent's full rounds of being sent back, so it would cost as much as "unit tests that can never pass" for little more.
- **A gated run resumed** after it was interrupted. It is saved as it goes, but stopping one at the right moment needs the chat's Ctrl-C.
- **The web tools** and the OS sandbox's walls. They are asserted only through what reaches the project: nothing outside `plain_modules/` and `.turri/` may change.

## Adding a scenario

Write the test (see "Writing a test" in the README), then describe it here in its file's section, under a heading that is its test's name. Say what it sets up, what it does, and what it checks, in a few sentences of prose. If it fails on a bug in turri, say so under **Fails today**, and take that out once the bug is fixed.
