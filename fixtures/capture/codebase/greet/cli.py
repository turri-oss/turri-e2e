"""The command line of greet: `greet hello <name>` and `greet shout <text>`."""

import argparse
import sys


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="greet", description="Say hello to someone, or shout.")
    commands = parser.add_subparsers(dest="command", required=True)
    hello = commands.add_parser("hello", help="greet someone by name")
    hello.add_argument("name", help="who to greet")
    shout = commands.add_parser("shout", help="print the text in capitals, with an exclamation mark")
    shout.add_argument("text", help="what to shout")
    return parser


def hello(name: str) -> str:
    if not name.strip():
        raise ValueError("the name is empty")
    return f"Hello, {name.strip()}!"


def shout(text: str) -> str:
    return f"{text.upper()}!"


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        if args.command == "hello":
            print(hello(args.name))
        else:
            print(shout(args.text))
    except ValueError as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
