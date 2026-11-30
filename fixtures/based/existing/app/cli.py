"""The command line of tally."""

import argparse
import logging

VERSION = "1.0.0"

logger = logging.getLogger(__name__)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="tally", description="A command-line tool that counts.")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("version", help="print the version of tally")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    if args.command == "version":
        print(f"tally {VERSION}")
    return 0
