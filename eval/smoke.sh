#!/usr/bin/env bash
# Quick live check of a deployed app: three claims against one source, printing each verdict.
# Usage: eval/smoke.sh https://before-you-send.amplify.app
set -euo pipefail
BASE="${1:?base URL}"
SRC='Replacement filters cost $39 for the P20 and $49 for the P40 and P60. Of 11,280 homes completed, Port Ambry built 4,510, short of the target of 13,000.'
curl -s "$BASE/api/status" | jq -c '{build, guardrail: .grounding}'
for CLAIM in 'Filters for the P40 cost $39.' 'Port Ambry built nearly half of the homes completed.' 'Completions fell 1,720 short of the target.'; do
  jq -n --arg c "$CLAIM" --arg s "$SRC" '{claim:$c, excerpt:$s}' \
    | curl -s -X POST "$BASE/api/verify" -H 'content-type: application/json' -d @- \
    | jq -c --arg c "$CLAIM" '{claim:$c, verdict, mode, grounding: .checks.grounding, why: .explanation[0:90]}'
done
