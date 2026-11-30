#!/usr/bin/env bash
# The conformance tests of a Python command-line build, with the static checks of the tests: ruff's formatter in check
# mode, ruff's linter and mypy - as stdlib/cli/conformance/python-argparse asks: pytest, the tool run as a separate
# process with `uv run --project <the built code> <tool>`.
#
#   run_conformance_tests_python.sh <build folder> <conformance tests folder>
#
# Both folders are read only. The build is staged in a working folder of this run's own and installed there with uv; the
# tests are read in place, with their tools - pytest, ruff and mypy - in a virtual environment of their own.
#
# What the tests are given, in the environment of pytest:
#   BUILD_FOLDER - the absolute path of the staged, installed build: run the tool as
#                  `uv run --project "$BUILD_FOLDER" <tool> ...`
# The tests may import pytest and the standard library, and nothing else. Every setting of the checks is pinned here;
# no configuration in the tests folder or the build folder is read.
#
# Every check runs, and the tests run whatever the checks said, so one run reports both.
# Exit codes: 0 all pass; 1 conformance tests in the build folder, or no tests found; 2 a filesystem problem; 69 a bad
# invocation or a toolchain missing on this machine; 80 the tests passed and only their static checks did not; any
# other, the failing install's or pytest's own.

set -u
UNRECOVERABLE_ERROR_EXIT_CODE=69
STATIC_CHECKS_FAILED=80

echo "===== [1/8] Toolchain check ====="
if ! command -v uv >/dev/null 2>&1; then
  echo "Error: uv is not installed on this machine (https://docs.astral.sh/uv/)."
  exit $UNRECOVERABLE_ERROR_EXIT_CODE
fi
echo "uv: $(command -v uv) - $(uv --version)"
PYTHON="$(uv python find --system --no-python-downloads 3.12 2>/dev/null)" || {
  echo "Error: Python 3.12 is not installed on this machine; no runtime is downloaded."
  exit $UNRECOVERABLE_ERROR_EXIT_CODE
}
echo "Python: $PYTHON - $("$PYTHON" --version 2>&1)"

echo "===== [2/8] Argument validation ====="
if [ -z "${1:-}" ] || [ -z "${2:-}" ]; then
  echo "Usage: $0 <build folder> <conformance tests folder>"
  exit $UNRECOVERABLE_ERROR_EXIT_CODE
fi
BUILD_SOURCE="$(cd "$1" 2>/dev/null && pwd)" || { echo "Error: the build folder '$1' does not exist."; exit 2; }
CONFORMANCE_TESTS_FOLDER="$(cd "$2" 2>/dev/null && pwd)" || { echo "Error: the conformance tests folder '$2' does not exist."; exit 2; }
echo "Build folder (read only):             $BUILD_SOURCE"
echo "Conformance tests folder (read only): $CONFORMANCE_TESTS_FOLDER"

echo "===== [3/8] Conformance tests in the build folder ====="
# Conformance tests live in the conformance tests folder and nowhere else: one in the build folder would run as no part
# of the suite. Refuse.
MISPLACED=$( (grep -rlE --exclude=".turri*" --exclude-dir=.venv --exclude-dir=__pycache__ \
    "(conformance tests|(conformance|acceptance) scenario [a-z0-9-]+) of [^[:space:]:]+:[a-z0-9-]+" "$BUILD_SOURCE" 2>/dev/null; \
  find "$BUILD_SOURCE" -type f \( -ipath "*conformance*" -o -ipath "*acceptance*" \) -iname "*test*" \
    -not -name ".turri*" -not -path "*/.venv/*" 2>/dev/null) | sort -u)
if [ -n "$MISPLACED" ]; then
  printf "Error: conformance tests found in the build folder %s - they belong in the conformance tests folder %s:\n%s\n" \
    "$BUILD_SOURCE" "$CONFORMANCE_TESTS_FOLDER" "$MISPLACED"
  exit 1
fi
echo "None found."

echo "===== [4/8] Working folder ====="
# A folder of its own each run: runs side by side never share one.
WORKING_FOLDER="$(mktemp -d "/tmp/python_$(basename "$BUILD_SOURCE").XXXXXX")" || { echo "Error: could not create a working folder in /tmp."; exit 2; }
trap 'chmod -R u+w "$WORKING_FOLDER" 2>/dev/null; rm -rf "$WORKING_FOLDER"' EXIT
BUILD_FOLDER="$WORKING_FOLDER/build"
TOOLS="$WORKING_FOLDER/.conformance-tools"
mkdir -p "$BUILD_FOLDER"
echo "Working folder: $WORKING_FOLDER"

echo "===== [5/8] Stage and install the build ====="
EXCLUDES=(--exclude=.venv --exclude=venv --exclude=__pycache__ --exclude=.mypy_cache --exclude=.ruff_cache --exclude=.pytest_cache --exclude=.git)
tar -C "$BUILD_SOURCE" "${EXCLUDES[@]}" -cf - . | tar -C "$BUILD_FOLDER" -xf - || { echo "Error: could not copy the build folder."; exit 2; }
if [ ! -f "$BUILD_FOLDER/pyproject.toml" ]; then
  echo "Error: the build has no pyproject.toml - the tool and its [project.scripts] are declared there."
  exit 1
fi
export UV_PYTHON="$PYTHON" UV_PYTHON_DOWNLOADS=never PYTHONDONTWRITEBYTECODE=1
export UV_CACHE_DIR="${UV_CACHE_DIR:-$WORKING_FOLDER/.uv-cache}"
unset PYTHONPATH PYTHONHOME VIRTUAL_ENV
echo "+ uv sync --project $BUILD_FOLDER (the tool and its dependencies, into its .venv)"
uv sync --project "$BUILD_FOLDER" || exit $?

echo "===== [6/8] The tests' tools ====="
echo "+ uv venv $TOOLS && uv pip install --python $TOOLS pytest ruff mypy"
uv venv --quiet "$TOOLS" || exit $?
uv pip install --quiet --python "$TOOLS" pytest ruff mypy || exit $?
if [ -d "$TOOLS/Scripts" ]; then TOOLS_BIN="$TOOLS/Scripts"; else TOOLS_BIN="$TOOLS/bin"; fi
echo "pytest $("$TOOLS_BIN/pytest" --version 2>&1 | head -1), $("$TOOLS_BIN/ruff" --version), $("$TOOLS_BIN/mypy" --version)"

echo "===== [7/8] Static checks of the conformance tests ====="
cd "$WORKING_FOLDER" || exit 2
cat > .conformance-mypy.ini <<'INI'
[mypy]
disallow_untyped_defs = True
follow_imports = silent
ignore_missing_imports = True
INI
CHECKS=0
echo "+ ruff format --check --no-cache --isolated $CONFORMANCE_TESTS_FOLDER"
"$TOOLS_BIN/ruff" format --check --no-cache --isolated "$CONFORMANCE_TESTS_FOLDER" || CHECKS=1
echo "+ ruff check --no-cache --isolated --output-format concise --no-fix $CONFORMANCE_TESTS_FOLDER"
"$TOOLS_BIN/ruff" check --no-cache --isolated --output-format concise --no-fix "$CONFORMANCE_TESTS_FOLDER" || CHECKS=1
echo "+ mypy --config-file .conformance-mypy.ini --cache-dir ./.mypy_cache --no-color-output $CONFORMANCE_TESTS_FOLDER"
"$TOOLS_BIN/mypy" --config-file .conformance-mypy.ini --cache-dir ./.mypy_cache --no-color-output --show-column-numbers "$CONFORMANCE_TESTS_FOLDER" || CHECKS=1
[ "$CHECKS" -eq 0 ] && echo "Static checks of the conformance tests: passed" || echo "Static checks of the conformance tests: FAILED - the findings are above"

echo "===== [8/8] Conformance tests ====="
export BUILD_FOLDER
# No cache and no bytecode: the tests folder is read only.
echo "+ BUILD_FOLDER=$BUILD_FOLDER pytest -p no:cacheprovider --rootdir $CONFORMANCE_TESTS_FOLDER $CONFORMANCE_TESTS_FOLDER"
"$TOOLS_BIN/pytest" -p no:cacheprovider --rootdir "$CONFORMANCE_TESTS_FOLDER" "$CONFORMANCE_TESTS_FOLDER"
TESTS=$?
if [ "$TESTS" -eq 5 ]; then
  echo "Error: no conformance tests were collected in $CONFORMANCE_TESTS_FOLDER."
  TESTS=1
fi

echo "===== Summary ====="
if [ "$TESTS" -ne 0 ]; then
  STATUS=$TESTS
elif [ "$CHECKS" -ne 0 ]; then
  echo "The conformance tests pass, and their static checks do not."
  STATUS=$STATIC_CHECKS_FAILED
else
  STATUS=0
fi
echo "static checks of the tests: $([ "$CHECKS" -eq 0 ] && echo passed || echo failed); conformance tests (pytest): exit $TESTS"
echo "Exit: $STATUS; build: $BUILD_SOURCE; conformance tests: $CONFORMANCE_TESTS_FOLDER; working folder: $WORKING_FOLDER"
exit "$STATUS"
