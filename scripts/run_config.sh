#!/usr/bin/env bash
# Usage: scripts/run_config.sh <A|B|Best> <tasks_dir> <out_dir> [n_concurrent]
# Runs one configuration through Harbor 0.28.0 on every task in <tasks_dir>.
set -euo pipefail
CFG=$1; TASKS=$2; OUT=$3; N=${4:-1}
case $CFG in
  A)    MODEL=google/gemini-3.5-flash-lite; MODE=off ;;
  B)    MODEL=google/gemini-3.1-flash-lite; MODE=off ;;
  Best) MODEL=google/gemini-3.5-flash-lite;     MODE=auto ;;   # selection switches to copperline/auto at session start
  *) echo "unknown config $CFG"; exit 1 ;;
esac
export HARBOR_TELEMETRY=0 PYTHONPATH="$(cd "$(dirname "$0")/.." && pwd)${PYTHONPATH:+:$PYTHONPATH}"
harbor run -p "$TASKS" -a harbor_agent.copperline_pi:CopperlinePi -m "$MODEL" \
  --ak version=1.8.0 \
  --ae GEMINI_API_KEY="$GEMINI_API_KEY" --ae OPENROUTER_API_KEY="$OPENROUTER_API_KEY" \
  --ae ROUTER_MODE=$MODE --ae ROUTER_ENGINE=${ROUTER_ENGINE:-rules} \
  -o "$OUT/$CFG" -n "$N"
