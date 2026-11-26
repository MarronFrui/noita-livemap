#!/usr/bin/env bash
# Run a Ghidra headless export against the campaign project (read-only, no analysis).
# usage: src/research/scripts/re-ghidra.sh bounds <file> | asm <dir> <va,va,...>
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
export JAVA_HOME="${REA_JAVA_HOME:-$HOME/tools/jdk}"
G="${REA_GHIDRA_DIR:-$HOME/tools/ghidra}"
PROJ="${REA_GHIDRA_PROJECT_DIR:-$HOME/work/ghidra-projects}"
"$G/support/analyzeHeadless" "$PROJ" noita -process -noanalysis -readOnly \
  -scriptPath "$ROOT/src/research/scripts/ghidra" -postScript ExportFunctions.java "$@" 2>&1 | grep -E 'NOFUNC|ERROR|Exception' || true
