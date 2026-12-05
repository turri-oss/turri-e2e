# turri-e2e

The suite runs turri for real against a real model (README.md says how). Read the README before changing a test.

## It runs on Windows too

turri runs on macOS, Linux and Windows, and so must this suite. Every change has to keep it working on all three.
Before calling a change done, run the tests it touches on Windows as well as on macOS, not only the platform you are on.
On Windows the suite runs from PowerShell or cmd with Node, and turri's scripts run in Git Bash. uv, and Python 3.12 that
`uv python find --system 3.12` finds, have to be installed.

What differs on Windows, and where the suite already handles it:

- **No signals.** `process.kill(pid, "SIGINT")` ends a process outright, so turri's handlers never run. On Windows,
  turri runs on a console of its own (`scripts/e2e-console.cs`, built by `src/windows.ts`), and Ctrl-C is typed at
  that console. `RunningTurri.signal` does this. On Windows it takes only SIGINT (Ctrl-C) and SIGKILL or SIGTERM (which
  terminate turri). A turri the suite terminated exits with code 1, which is reported as the signal it was sent. Send
  signals through `RunningTurri.signal`, never with `process.kill`.
- **No process groups.** `process.kill(-pid)` does nothing on Windows. A process's group there is its process tree:
  use `groupAlive`, `processesNaming` (`src/processes.ts`) and `killTree` (`src/windows.ts`), never `kill(-pid)` or `ps`.
  Spawn with `detached: !WINDOWS, windowsHide: true`. On Windows, `detached` means no console at all.
- **No SIGTERM, no SIGHUP, no pseudo-terminal.** Tests that need them are skipped on Windows with
  `skipIf(process.platform === "win32")` and a comment saying why. Skip only what Windows cannot do, never a test
  that fails there for another reason: fix that test, or turri.
- **Line endings.** Programs print `\r\n` on Windows. Normalise before comparing output.
- **Paths.** Windows writes `C:\...` with backslashes, and Git Bash writes `/c/...`. Command lines may contain either,
  in any case. Compare with `comparablePath`, and build paths with `node:path`, never by joining strings with `/`.
- **The fixtures' testing scripts** run under Git Bash, where `/tmp` is `%TEMP%`. Keep them portable: no GNU-only or
  macOS-only flags, and `uv`, not `python3`.
