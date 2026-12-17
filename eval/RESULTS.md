# Evaluation results

All numbers below are for the **offline rule checker only** (no model). The AI judge needs Amazon Bedrock, which was not available while building, so its numbers are still to be measured after the first preview deploy.

## Method

Each test case is one claim, one source excerpt and the expected verdict (`supported`, `contradicted` or `not_found`). `eval/run.ts` sends every case through the same code the app uses and reports:

- exact verdict accuracy
- how many wrong claims were caught as "contradicted"
- **false "supported"**: claims that are wrong or not in the source but got a green verdict. This is the number that matters most, because a false green is what makes people forward a wrong answer.

| Set | Who wrote it | Size | Role |
|---|---|---|---|
| `cases.json` | the builder, while building | 33 claims, 7 sources | development set |
| `heldout.json` | a separate writer that never saw the code | 57 claims | first blind test, later used to diagnose errors |
| `final.json` | a second separate writer that never saw the code | 60 claims | final blind test, run once before the last fixes |

## Results

| Set | Exact accuracy | Wrong claims caught | False "supported" |
|---|---|---|---|
| Development | 31/33 (93.9%) | 10/12 | 0/18 |
| Held-out, first run (before the rules were made conservative) | 32/57 (56.1%) | n/a | 9/34 (26%) |
| Held-out, after fixes (no longer blind) | 29/57 (50.9%) | 5/20 | 0/34 |
| **Final blind set, first and only blind run** | **36/60 (60.0%)** | **5/21** | **4/36 (11%)** |
| Final set after later fixes (no longer blind) | 37/60 (61.7%) | 6/21 | 3/36 |

### True claims the rules leave unconfirmed

Being cautious has a cost: true claims often end up "not in this source" instead of "supported".

| Set | True claims left as "not found" |
|---|---|
| Development | 0/15 |
| Held-out, after fixes | 13/23 |
| Final set, after fixes | 8/24 |

(The first blind run of the final set did not record this figure.) This is why the rules are only a fallback: on the blind run they gave a false green on 4 of 36 claims that were wrong or not in the source, and after fixes they confirm 10 of 23 and 16 of 24 true claims.

The honest headline is the bold row: on claims it had never seen, the rule checker gave a false green 11% of the time and caught about a quarter of the wrong claims.

## What the errors taught us

- The first blind run showed the rules were overfitted: word overlap was being treated as support. After that, overlap alone can never give "supported", and figures must match with their unit and scale.
- The remaining misses on the final set are meaning errors: a role swap (who scored), a place that appears elsewhere in the source, an ordinal quarter word, and a missing unit. Rules can't read meaning, which is why the app labels a rule-only match "Figures match: check the meaning" instead of a plain green, and why the AI judge plus the Bedrock grounding check are the main path.

## Measuring the AI mode: plan

The final set has been used to fix the rules, so the AI judge gets a new blind set:

1. A person, or a model from a different company than the Bedrock model that judges, who has not seen the code or the earlier sets writes 120 to 150 claims against 15 to 20 real public sources (company results, government statistics, sports reports, science news), about one third each true, wrong and not in the source. Wrong claims must include meaning errors (who did what, where, which period), not only changed figures, and the set must also cover negation, dates, currencies, units, quotes, cause and effect, claims with two facts in one sentence, and a few sources with instructions planted in them (prompt injection). A second file holds 10 to 15 full AI answers with every checkable sentence marked, to measure how many claims the splitter finds (claim recall), and each wrong claim gets a reference correction, to score the suggested fixes.
2. The set is frozen before the first run and stored as `eval/blind2.json`, with the date and a SHA-256 of the file written down first. The article says who wrote it.
3. It is run once against the deployed preview, and the numbers go into the article as they come out, always as "N of M" with the denominator. Answers the runner files under "rules fallback" are reported separately and never counted as AI results. Any fix after that is reported as "after fixes", as above.
4. Targets: false "supported" under 3%, wrong claims caught above 70%, true claims confirmed above 80%. With about 80 to 100 claims that are wrong or not in the source, 3% is 2 or 3 claims, and zero misses in one run would not prove a rate under 1%: these are results of one test, not guarantees.
5. Anything not measured stays blank in the article. No estimate is written up as a result.

## To do after deploy

```bash
BYS_URL=https://<preview-url> BYS_CASES=blind2.json node --experimental-strip-types eval/run.ts
```

The runner:

- scores each answer in its own group: AI alone, AI plus the grounding check, AI with the grounding check failing, and rules fallback. A rules answer never counts toward an AI score; `BYS_STRICT=1` stops the run at the first one instead;
- writes every answer to `eval/out/<set>.<setup>.jsonl` as it arrives, so a run that stops on an error carries on from the same place when started again (`BYS_FRESH=1` starts over). The setup fingerprint covers the test file's contents, the app address, and the model, guardrail settings and `APP_BUILD` label the app reports at `/api/status`; if any of them changed, the run starts a new file instead of mixing answers. Set `APP_BUILD` on every deploy so a code change counts as a new setup;
- adds up the Bedrock calls each answer reports (verdict, fix re-checks, grounding) per group, for the cost section;
- waits between requests (`BYS_DELAY_MS`, 21 seconds by default, about an hour for 150 claims). To go faster on the private preview, raise `RATE_LIMIT_PER_IP` there for the run and set it back after; when a usage limit is hit it waits a minute and asks again rather than scoring a rules answer. User testing with 5 to 10 people (time to check one answer, how many errors they catch with and without the app) is still to be done.
