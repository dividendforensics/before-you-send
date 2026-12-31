# Local review branch

This snapshot is for offline evaluation of the deterministic checks. The server
cannot instantiate an AI model or a Bedrock guardrail. Model and guardrail
environment variables do not enable them. Remote evaluation via BYS_URL is
refused. The HTTP smoke helper exits with status 64 before any request, even
for local URLs. Use synthetic data and run npm test with dependencies already installed.
A missing AI score means that check was not run. It is not evidence of safety.

The project description below documents the competition version. Its deployment
and live-service instructions do not apply to this branch. No production site,
billing setting or competition submission has been changed by this patch.

# Before You Send

Check what the AI said before you pass it on.

AI answers sound just as sure when a figure, a date or a quote is wrong. Before You Send turns one pasted answer into a short, risk-ranked list of checkable claims, helps you compare each one with the original source in about a minute, and gives you a receipt to send along with the answer.

## How it works

1. **Paste** an AI answer. The app splits it into claims that can be checked on their own (figures, quotes, citations, dates, names, cause and effect), adds the context each one needs ("About: Northwind Coffee, 2025"), ranks the riskiest first, and puts opinions and predictions in a separate "can't be checked against a source" list.
2. **Check** each claim. Every card says what to look for, opens a ready-made search, and asks who published the source you found (the original, a second-hand report, or not sure). Paste the relevant part of the source and press *Compare with source*.
3. **See the evidence.** The deciding sentence is highlighted inside the source, with any sentence that points the other way marked separately. If the claim is wrong, the card suggests the smallest correction. Sentences of the answer that never became a claim are listed, so nothing is silently skipped.
4. **Send with receipts.** Copy a corrected answer, a plain-text receipt with the exact source quotes, or a receipt card image.

## Why you can trust the verdict

- **Quote lock.** A verdict only counts when the evidence quote appears word for word in the source you pasted. The comparison ignores spacing, letter case and curly versus straight quote marks, nothing else. If the quote isn't there, the verdict drops to *not in this source*.
- **Figures are checked by code, not by the model.** Numbers are compared with their unit and scale (1.2 million = 1,200,000; miles are not kilometres).
- **Second judge (optional).** With an Amazon Bedrock Guardrail, each verdict also gets a contextual grounding score. Below the threshold, a "supported" verdict is downgraded.
- **Two judges, one flag.** The rule checker always runs too. When it disagrees with the AI, the card says so.
- **Corrections are judged again.** In AI mode a suggested fix is sent back as a new claim, in a separate call that doesn't see the original claim, and shown only if that call finds it supported with its quote in the source and every figure in the source. Without the AI, a fix from the rules is labelled "figures checked, meaning not".
- **A verdict belongs to its source.** Changing the pasted source clears the verdict and cancels a check that is still running; a late answer for the old source is thrown away.
- **Coverage is shown.** Any sentence of the answer that wasn't turned into a claim is listed on screen and on the receipt, so "7 claims checked" never reads as "the whole answer is checked".
- **Failures are visible.** If the AI or the grounding check fails, the card and the page say so instead of quietly dropping it. Each card shows whether the grounding check was not set up, failed, or ran, and the receipt records it.
- **"Not in this source" is not "false".** It only means the pasted source doesn't settle the claim. Who published the source is asked separately from whether it matches.
- **Cautious labels.** A match found only by the rules reads "Figures match: check the meaning", never a plain green, and the receipt counts it as unconfirmed.
- **Make your own call first (optional).** For high-risk claims you can choose your verdict before the app shows its own.
- **You have the last word.** Every verdict can be changed by hand, and the receipt marks it as your own reading.

Nothing you paste is stored on the server. In AI mode, the answer and the sources you paste are sent to Amazon Bedrock in the app owner's AWS account to be checked; the page says so, and warns when the text looks like it holds an email address, a phone, account or card number, a password or key, or a confidential marking. Saving receipts in the browser (localStorage, last ten) can be turned off, and "Delete all saved receipts" clears them. Before copying a corrected answer that still has unconfirmed parts, the app warns once.

## Research behind the design

Each feature comes from published work on fact-checking and on how people rely on AI. A full list with links is in [docs/research.md](docs/research.md). The short version:

| Feature | Based on |
|---|---|
| Split into small claims with their own context | FActScore (Min et al., 2023); Molecular Facts (Gunjal & Durrett, 2024); decontextualization (Choi et al., 2021) |
| "Look for" question per claim | Chain-of-Verification (Dhuliawala et al., 2023) |
| Separate list for opinions and predictions | VeriScore (Song et al., 2024); Full Fact's checkable-claim practice |
| Quote lock and attribution check | Attributable to Identified Sources (Rashkin et al., 2023); AttributionBench (Li et al., 2024) |
| Figures checked by code | QuanTemp (Venktesh et al., 2024) |
| Grounding score as second judge | Amazon Bedrock Guardrails contextual grounding check; MiniCheck (Tang et al., 2024) |
| "Who published this source?" | Lateral reading (Wineburg & McGrew, 2017); SIFT (Caulfield) |
| Highlighted evidence, counter-evidence | Explanations that make checking cheap reduce over-reliance (Vasconcelos et al., 2023; Bansal et al., 2021) |
| Make your own call first | Cognitive forcing functions (Buçinca et al., 2021) |
| Smallest correction | RARR (Gao et al., 2023) |
| Receipt with quote, source and time | IFCN Code of Principles (transparency of sources) |

## Measured results

See [eval/RESULTS.md](eval/RESULTS.md). In short: on a blind set of 60 claims written by someone who never saw the code, the offline rule checker gave a false green on 4 of 36 wrong or unsupported claims (11%) and caught 5 of 21 wrong claims. The rules are a cautious fallback for figures. Meaning is the AI judge's job, and it is measured after deploy with a new blind set.

## Stack

- Next.js 16 (App Router), React 19, TypeScript
- AI SDK with Amazon Bedrock (`@ai-sdk/amazon-bedrock`), structured output validated with zod
- Amazon Bedrock Guardrails `ApplyGuardrail` for the grounding score (`@aws-sdk/client-bedrock-runtime`)
- Hosted on AWS Amplify Gen 3 (`amplify.jsonc`, Next.js adapter)

## Run locally

```bash
# Node.js 22.6 or later
npm install
npm run dev        # http://localhost:3000, offline checker
npm test           # unit tests
BYS_CASES=final.json node --experimental-strip-types eval/run.ts   # evaluation
```

## Settings

| Variable | Needed for | Default |
|---|---|---|
| `BEDROCK_REGION` | AI judge | none |
| `AI_MODEL_ID` (or `BEDROCK_MODEL_ID`) | AI judge, an inference profile id your account can use | none, falls back to rules |
| `GUARDRAIL_ID` | grounding score | off |
| `GUARDRAIL_VERSION` | grounding score | `DRAFT` |
| `GUARDRAIL_REGION` | grounding score | `BEDROCK_REGION` |
| `GROUNDING_THRESHOLD` | grounding score | `0.7` |
| `RATE_LIMIT_PER_IP` | AI checks per connection per 10 minutes, per server instance | `30` |
| `RATE_LIMIT_TOTAL` | AI checks per 10 minutes for everyone together, per server instance | `300` |
| `APP_BUILD` | a label for this deploy (for example the commit), shown at `/api/status` so test runs on different builds are never mixed | empty |

### Turning on the grounding check (optional)

The Amplify Bedrock integration grants `bedrock:InvokeModel` and related read actions, not `bedrock:ApplyGuardrail`. In the default `scoped` permission mode the app can't call the guardrail, and the card shows "Bedrock grounding check is set up but failed". To turn it on:

1. Create a guardrail with a contextual grounding check in the Bedrock console and note its id and version.
2. Give the environment a role of your own (`aws amplifygen3 env edit --env preview --role-arn <role>`) that allows the Bedrock model actions plus `bedrock:ApplyGuardrail` on that guardrail's ARN, and switch the environment to `full` permission mode. Write the role with only those statements, so `full` mode exposes nothing more.
3. Set `GUARDRAIL_ID` and `GUARDRAIL_VERSION`, deploy, run one check, and open `/api/status`: `last.grounding.state` should read `ok`.

Without these steps the app works the same, with the grounding check off.

### Cost safety

The URL is public, so plan for abuse before sharing it. Three layers, from weakest to strongest:

1. **In-app limits** (30 AI checks per connection and 300 in total per 10 minutes; only well-formed requests count). Past a limit the app doesn't refuse: it answers with the built-in rules, which cost nothing, so the app keeps working while Bedrock calls stop. These counters live in one server instance's memory, so a restart resets them and several instances each keep their own: they slow abuse down, they are not a cap. Each call is also bounded (answer 12,000 characters, source 6,000, output tokens capped).
2. **An AWS Budgets alert.** It emails you; it does not stop anything. AWS says billing data behind budgets is updated at least once a day, so alerts and actions can come hours after the spending.
3. **A budget action that denies Bedrock (no AWS Organizations needed).** A budget can apply an IAM policy automatically when it crosses a threshold. Make a cost budget filtered to Amazon Bedrock and attach an action that applies a policy denying `bedrock:InvokeModel*` (and `bedrock:ApplyGuardrail` if used) to the role the app runs with. This is simplest when you gave the environment your own role (see the grounding section); whether a budget action can change the role Amplify manages in `scoped` mode is not something this project has tested. Because of the billing-data delay above, it is a backstop, not an instant stop.
4. **An AI budget that blocks Bedrock.** AWS Budgets can block new Bedrock requests when an account-level AI budget reaches its limit, using a service control policy. It needs AWS Organizations: the budget is created in the management account, and the block applies to member accounts, so the app has to run in a member account. See AWS's guide "Blocking Amazon Bedrock usage with an AI budget". AWS's guide doesn't say how quickly the block takes effect after spending crosses the limit, so keep the alert as well.

**In an emergency**, take the model setting away and deploy again: remove `AI_MODEL_ID` (and `BEDROCK_MODEL_ID` if the Bedrock integration pinned one) with `aws amplifygen3 var` and run `deploy`. With no model id the app makes no Bedrock calls and answers every check with the built-in rules, so the URL keeps working.

**What one check costs.** Finding the claims is one Bedrock call per answer. Checking a claim is one call, plus one or two more when the verdict is "contradicted" (the fix is judged again), plus one grounding call when the guardrail is on. Each response carries `calls`, and the server logs one line per request with the counts and timing only (never the text or the address), so the real cost per check can be measured after deploy.

## Deploy on AWS Amplify Gen 3

```bash
aws amplifygen3 create --name before-you-send
aws amplifygen3 integration connect bedrock --name checker_ai --app before-you-send --env preview --env production
aws amplifygen3 var set AI_MODEL_ID <inference-profile-id> -e preview -e production
aws amplifygen3 deploy -e preview
```

`amplify.jsonc` builds the app with `npx @aws-amplifygen3/adapter-nextjs` into `.amplify`. After deploying, open `/api/status`: `last.ai.state` shows whether the last AI call worked.

## Project layout

```
app/          page, layout, styles, API routes (claims, verify, status)
components/   Checker (paste → check flow) and Receipt (text + PNG card)
lib/          rule checker, quote lock, highlighting, grounding, AI setup, rate limit, health
tests/        node:test unit tests
eval/         test sets, runner and results
```

## Example

*Try an example* loads a made-up answer about a fictional coffee company with its made-up annual report: a wrong growth figure, a changed quote, a cause the report never states and a cost figure that went the other way.

## License

MIT
