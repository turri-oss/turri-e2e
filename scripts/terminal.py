#!/usr/bin/env python3
"""A terminal for a program the suite drives as a person would: `terminal.py <program> [args...]`.

The program runs on a pseudo-terminal of its own - a screen of E2E_PTY_COLS x E2E_PTY_ROWS, 160 x 50 by default - so it
draws its screen and reads keys as in a real terminal. What this process reads on its standard input is typed at it;
what the program draws comes out on this process's standard output, as it drew it. Its pid is said first, on standard
error: `pty: <pid>` - it leads a session and a process group of its own, as a program started in a terminal does.
SIGTERM, SIGHUP and SIGINT given to this process go to the program's group. It exits as the program did.
"""
import fcntl
import os
import pty
import select
import signal
import struct
import sys
import termios

if len(sys.argv) < 2:
    sys.exit("usage: terminal.py <program> [args...]")

cols = int(os.environ.get("E2E_PTY_COLS", "160"))
rows = int(os.environ.get("E2E_PTY_ROWS", "50"))

pid, master = pty.fork()
if pid == 0:
    # The terminal's size, set before the program starts and asks for it.
    fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
    os.environ["TERM"] = os.environ.get("E2E_PTY_TERM", "xterm-256color")
    # A plain terminal, not the one the suite was started from: no terminal that shows images is named, so the screen
    # is text - pictures are drawn in half blocks.
    for name in list(os.environ):
        if name in ("TERM_PROGRAM", "TERM_PROGRAM_VERSION", "LC_TERMINAL", "LC_TERMINAL_VERSION", "COLORTERM", "TMUX", "STY") or name.startswith(
            ("KITTY_", "GHOSTTY_", "WEZTERM_", "ITERM_", "WARP_", "VSCODE_", "KONSOLE_")
        ):
            del os.environ[name]
    os.environ["COLUMNS"] = str(cols)
    os.environ["LINES"] = str(rows)
    os.execvp(sys.argv[1], sys.argv[1:])

sys.stderr.write(f"pty: {pid}\n")
sys.stderr.flush()


def forward(signum, _frame):
    try:
        os.killpg(pid, signum)
    except ProcessLookupError:
        pass


for each in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT):
    signal.signal(each, forward)

stdin = sys.stdin.fileno()
stdout = sys.stdout.fileno()
reading = [master, stdin]
while True:
    try:
        ready, _, _ = select.select(reading, [], [])
    except InterruptedError:
        continue
    if master in ready:
        try:
            data = os.read(master, 65536)
        except OSError:
            data = b""
        if not data:
            break
        os.write(stdout, data)
    if stdin in ready:
        data = os.read(stdin, 65536)
        if not data:
            # Nothing more to type: the terminal stays open until the program leaves.
            reading.remove(stdin)
        else:
            os.write(master, data)

_, status = os.waitpid(pid, 0)
sys.exit(os.waitstatus_to_exitcode(status) if hasattr(os, "waitstatus_to_exitcode") else status >> 8)
