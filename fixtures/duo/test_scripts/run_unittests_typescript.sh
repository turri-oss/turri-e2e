#!/bin/bash
# The unit tests of a TypeScript build, with its static checks: Prettier in check mode, ESLint and tsc, each from
# the project's own devDependencies, then Vitest - as stdlib/lang/typescript and stdlib/cli/typescript-commander ask.
#
#   run_unittests_typescript.sh <build folder>
#
# The build folder is read only: the build is staged in a working folder in /tmp and everything runs there.
# Every check runs, and the tests run whatever the checks said, so one run reports both.
# Exit codes: 0 all pass; 1 bad usage; 2 a filesystem problem; 69 a toolchain missing on this machine;
# 80 the tests passed and only the static checks did not; any other, the failing install or test tool's own.

set -u
STATIC_CHECKS_FAILED=80
REQUIRED_NODE_MAJOR=24

echo "===== [1/8] Toolchain check ====="
for tool in node npm; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "Error: $tool is not installed on this machine (Node.js $REQUIRED_NODE_MAJOR with npm is required)."
    exit 69
  fi
done
NODE_VERSION="$(node --version)"
NODE_MAJOR="$(echo "$NODE_VERSION" | sed -E 's/^v([0-9]+).*/\1/')"
echo "node: $(command -v node) - $NODE_VERSION"
echo "npm:  $(command -v npm) - $(npm --version)"
if [ "$NODE_MAJOR" -lt "$REQUIRED_NODE_MAJOR" ] 2>/dev/null; then
  echo "Error: Node.js $REQUIRED_NODE_MAJOR or newer is required; found $NODE_VERSION."
  exit 69
fi
[ "$NODE_MAJOR" -ne "$REQUIRED_NODE_MAJOR" ] && echo "Note: the stack targets Node.js $REQUIRED_NODE_MAJOR; running on $NODE_VERSION."

echo "===== [2/8] Argument validation ====="
if [ -z "${1:-}" ]; then
  echo "Usage: $0 <build folder>"
  exit 1
fi
SOURCE="$(cd "$1" 2>/dev/null && pwd)" || { echo "Error: the build folder '$1' does not exist."; exit 2; }
echo "Build folder (read only): $SOURCE"

echo "===== [3/8] Working folder ====="
# A folder of its own each run: runs side by side never share one.
WORKING_FOLDER="$(mktemp -d "/tmp/node_$(basename "$SOURCE").XXXXXX")" || { echo "Error: could not create a working folder in /tmp."; exit 2; }
trap 'rm -rf "$WORKING_FOLDER"' EXIT
echo "Working folder: $WORKING_FOLDER"

echo "===== [4/8] Copy the build ====="
EXCLUDES=(--exclude=node_modules --exclude=dist --exclude=coverage --exclude=.git --exclude='*.tsbuildinfo')
echo "+ tar -C $SOURCE ${EXCLUDES[*]} -cf - . | tar -C $WORKING_FOLDER -xf -"
tar -C "$SOURCE" "${EXCLUDES[@]}" -cf - . | tar -C "$WORKING_FOLDER" -xf - || { echo "Error: could not copy the build folder."; exit 2; }

echo "===== [5/8] Enter the working folder ====="
cd "$WORKING_FOLDER" 2>/dev/null || { echo "Error: cannot enter $WORKING_FOLDER."; exit 2; }
echo "Now in: $(pwd)"

echo "===== [6/8] Dependencies ====="
if [ ! -f package.json ]; then
  echo "Error: there is no package.json - the project's dependencies, vitest, typescript, prettier and eslint among them, go in it."
  exit 1
fi
# The npm cache: the one turri hands over, else one inside the working folder - never ~/.npm.
export npm_config_cache="${npm_config_cache:-$WORKING_FOLDER/.npm-cache}"
export npm_config_update_notifier=false npm_config_fund=false npm_config_audit=false
unset NODE_PATH
echo "npm cache: $npm_config_cache; node_modules: $WORKING_FOLDER/node_modules"
if [ -f package-lock.json ]; then
  echo "+ npm ci (from package-lock.json)"
  npm ci || { STATUS=$?; echo "Error: npm ci failed with exit $STATUS in $(pwd)"; exit $STATUS; }
else
  echo "package-lock.json is missing - installing from package.json"
  echo "+ npm install"
  npm install || { STATUS=$?; echo "Error: npm install failed with exit $STATUS in $(pwd)"; exit $STATUS; }
fi
BIN="$WORKING_FOLDER/node_modules/.bin"

echo "===== [7/8] Static checks ====="
CHECKS=0
for tool in prettier eslint tsc; do
  if [ ! -x "$BIN/$tool" ]; then
    pkg="$tool"; [ "$tool" = tsc ] && pkg=typescript
    echo "package.json:1:1: $pkg is not in devDependencies - add it with \`npm install --save-dev $pkg\`"
    CHECKS=1
  fi
done
if [ -x "$BIN/prettier" ]; then
  echo "+ prettier --list-different --ignore-unknown ."
  "$BIN/prettier" --list-different --ignore-unknown . || CHECKS=1
fi
if [ -x "$BIN/eslint" ]; then
  echo "+ eslint --max-warnings 0 ."
  "$BIN/eslint" --max-warnings 0 . || CHECKS=1
fi
if [ -x "$BIN/tsc" ]; then
  TSC="$BIN/tsc"; [ -x "$BIN/vue-tsc" ] && TSC="$BIN/vue-tsc"
  if [ -f tsconfig.json ] && grep -Eq '"references"[[:space:]]*:' tsconfig.json; then
    echo "+ $(basename "$TSC") --build --pretty false"
    "$TSC" --build --pretty false || CHECKS=1
  else
    echo "+ $(basename "$TSC") --noEmit --pretty false"
    "$TSC" --noEmit --pretty false || CHECKS=1
  fi
fi
[ "$CHECKS" -eq 0 ] && echo "Static checks: passed" || echo "Static checks: FAILED - the findings are above"

echo "===== [8/8] Unit tests ====="
echo "+ npx --no-install vitest run (in $(pwd))"
npx --no-install vitest run
TESTS=$?
[ "$TESTS" -ne 0 ] && echo "Unit tests failed: 'npx --no-install vitest run' in $(pwd), PATH=$PATH, npm_config_cache=$npm_config_cache"

echo "===== Summary ====="
if [ "$TESTS" -ne 0 ]; then
  STATUS=$TESTS
elif [ "$CHECKS" -ne 0 ]; then
  STATUS=$STATIC_CHECKS_FAILED
else
  STATUS=0
fi
echo "static checks: $([ "$CHECKS" -eq 0 ] && echo passed || echo failed); unit tests (npx vitest run): exit $TESTS"
echo "Exit: $STATUS; build: $SOURCE; working folder: $WORKING_FOLDER"
exit "$STATUS"
