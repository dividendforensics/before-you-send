// Reproducible benchmark for the checker.
//   node --experimental-strip-types eval/run.ts                 -> built-in rules (offline)
// This review build accepts local fixtures only.
//
// Against the deployed app every answer is put in one of four groups and scored separately, so a
// rules-only answer can never count toward the AI score:
//   ai              the AI judged it; the Bedrock grounding check is not set up
//   ai+guardrail    the AI judged it and the grounding check ran
//   ai, guardrail failed   the AI judged it but the grounding check is set up and failed
//   rules fallback  the AI was skipped (usage limit) or failed, so the built-in rules answered
//
// Every answer is appended to eval/out/<set>.<setup>.jsonl as soon as it arrives. Run the same command
// again after a crash and it carries on from where it stopped (BYS_FRESH=1 starts over).
// <setup> is a fingerprint of the test file's contents, the app address, and the model, guardrail settings
// and build label the app reports at /api/status. If any of these changed, the run goes to a new file
// and old answers are never mixed in.
// BYS_STRICT=1 stops at the first rules fallback instead of counting it separately.
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { verifyOffline } from "../lib/claims.ts";

type Gold = "supported" | "contradicted" | "not_found";
type Group = "offline" | "ai" | "ai+guardrail" | "ai, guardrail failed" | "rules fallback";
interface Case { id: string; source: string; claims: { text: string; gold: Gold }[] }
interface Calls { judge: number; fixRecheck: number; guardrail: number }
interface Row { key: string; gold: Gold; got: Gold; group: Group; text: string; calls?: Calls }

const file = process.env.BYS_CASES ?? "cases.json";
const raw = readFileSync(new URL(`./${file}`, import.meta.url), "utf8");
const data = JSON.parse(raw) as { cases: Case[] };
if (process.env.BYS_URL?.trim()) throw new Error("Remote evaluation is disabled in this review branch");
const url: string | undefined = undefined;
const strict = process.env.BYS_STRICT === "1";

const outDir = new URL("./out/", import.meta.url);
mkdirSync(outDir, { recursive: true });
// What this run is measuring. Answers are only ever combined with answers from the same setup.
let appSetup: unknown = null;
if (url) {
  const status = await fetch(`${url}/api/status`).then((r) => r.json()).catch(() => null);
  if (!status?.setup) throw new Error(`Couldn't read ${url}/api/status. Is the app deployed with the current code?`);
  appSetup = status.setup;
}
const setup = { data: createHash("sha256").update(raw).digest("hex"), url: url ?? "offline", app: appSetup };
const tag = createHash("sha256").update(JSON.stringify(setup)).digest("hex").slice(0, 10);
const outFile = new URL(`./${file.replace(/\.json$/, "")}.${url ? tag : "offline"}.jsonl`, outDir);
// Offline runs are fast and should reflect the current rules, so they always start fresh.
if ((!url || process.env.BYS_FRESH === "1") && existsSync(outFile)) writeFileSync(outFile, `${JSON.stringify({ setup })}\n`);
const done = new Map<string, Row>();
if (existsSync(outFile)) {
  for (const line of readFileSync(outFile, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const row = JSON.parse(line) as Row | { setup: unknown };
    if ("setup" in row) {
      if (JSON.stringify(row.setup) !== JSON.stringify(setup)) throw new Error(`${outFile.pathname} was written under another setup. Not mixing.`);
      continue;
    }
    done.set(row.key, row);
  }
} else {
  // First line records the setup, so the log says what it measured.
  writeFileSync(outFile, `${JSON.stringify({ setup })}\n`);
}
if (url && done.size) console.error(`Carrying on: ${done.size} answers already saved under the same setup.`);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// The deployed app allows 30 AI checks per address per 10 minutes, so space requests out (override with BYS_DELAY_MS).
// For a private measuring run, raise RATE_LIMIT_PER_IP on the preview environment instead, then set it back.
const delayMs = Number(process.env.BYS_DELAY_MS ?? 21_000);

function groupOf(body: { mode?: string; limited?: string; aiFailed?: boolean; checks?: { grounding?: number | null; groundingFailed?: boolean } }): Group {
  if (body.mode !== "ai") return "rules fallback";
  if (body.checks?.groundingFailed) return "ai, guardrail failed";
  return typeof body.checks?.grounding === "number" ? "ai+guardrail" : "ai";
}

async function judge(claim: string, source: string): Promise<{ got: Gold; group: Group; calls?: Calls }> {
  if (!url) return { got: verifyOffline(claim, source).verdict, group: "offline" };
  for (let attempt = 1; attempt <= 5; attempt++) {
    const res = await fetch(`${url}/api/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ claim, excerpt: source }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !["supported", "contradicted", "not_found"].includes(body.verdict)) {
      throw new Error(`The app answered ${res.status}: ${JSON.stringify(body).slice(0, 200)}. Results so far are saved; run again to continue.`);
    }
    // A usage limit means the rules answered instead of the AI: wait and ask again rather than score it.
    if (body.limited) {
      console.error(`  usage limit reached (${body.limited}), waiting a minute (attempt ${attempt})`);
      await sleep(60_000);
      continue;
    }
    const group = groupOf(body);
    if (group === "rules fallback" && strict) {
      throw new Error("The AI failed and the built-in rules answered (BYS_STRICT=1). Results so far are saved; run again to continue.");
    }
    await sleep(delayMs);
    return { got: body.verdict, group, calls: body.calls };
  }
  throw new Error("Still at the usage limit after 5 tries. Raise RATE_LIMIT_PER_IP on the preview app or wait. Results so far are saved.");
}

for (const c of data.cases) {
  for (const [i, cl] of c.claims.entries()) {
    const key = `${c.id}#${i}`;
    if (done.has(key)) continue;
    const { got, group, calls } = await judge(cl.text, c.source);
    const row: Row = { key, gold: cl.gold, got, group, text: cl.text, ...(calls ? { calls } : {}) };
    appendFileSync(outFile, `${JSON.stringify(row)}\n`);
    done.set(key, row);
  }
}

const labels: Gold[] = ["supported", "contradicted", "not_found"];
function report(name: string, rows: Row[]) {
  if (!rows.length) return;
  const m = Object.fromEntries(labels.map((g) => [g, Object.fromEntries(labels.map((l) => [l, 0]))])) as Record<Gold, Record<Gold, number>>;
  for (const r of rows) m[r.gold][r.got] += 1;
  const n = (g: Gold) => labels.reduce((a, l) => a + m[g][l], 0);
  const correct = rows.filter((r) => r.got === r.gold).length;
  const notTrueTotal = n("contradicted") + n("not_found");
  console.log(`\n== ${name}: ${rows.length} claims ==`);
  console.log(`Exact verdict accuracy: ${correct}/${rows.length}`);
  console.log(`Wrong claims caught as "contradicted": ${m.contradicted.contradicted}/${n("contradicted")}`);
  console.log(`False "supported" on claims that are wrong or not in the source: ${m.contradicted.supported + m.not_found.supported}/${notTrueTotal}`);
  console.log(`True claims confirmed ("supported"): ${m.supported.supported}/${n("supported")}`);
  console.log(`True claims left unconfirmed ("not_found"): ${m.supported.not_found}/${n("supported")}`);
  console.log("Confusion (rows = truth, columns = verdict):");
  console.log(["", ...labels].map((x) => x.padEnd(13)).join(""));
  for (const g of labels) console.log([g, ...labels.map((l) => String(m[g][l]))].map((x) => x.padEnd(13)).join(""));
  const withCalls = rows.filter((r) => r.calls);
  if (withCalls.length) {
    const sum = (k: keyof Calls, rs: Row[]) => rs.reduce((a, r) => a + (r.calls?.[k] ?? 0), 0);
    const all = (rs: Row[]) => sum("judge", rs) + sum("fixRecheck", rs) + sum("guardrail", rs);
    const contra = withCalls.filter((r) => r.got === "contradicted");
    console.log(
      `Bedrock calls: ${all(withCalls)} for ${withCalls.length} claims (verdict ${sum("judge", withCalls)}, fix re-checks ${sum("fixRecheck", withCalls)}, grounding ${sum("guardrail", withCalls)})` +
        (contra.length ? `; claims judged "contradicted" used ${all(contra)} calls for ${contra.length}` : ""),
    );
  }
  const misses = rows.filter((r) => r.got !== r.gold);
  if (misses.length) console.log(`Misses:\n${misses.map((r) => `  [${r.key}] expected ${r.gold}, got ${r.got}: ${r.text}`).join("\n")}`);
}

const rows = [...done.values()];
const total = data.cases.reduce((a, c) => a + c.claims.length, 0);
console.log(`Mode: ${url ? `deployed app at ${url}` : "built-in rules (offline)"}`);
console.log(`Set: ${file} · ${rows.length}/${total} claims answered across ${data.cases.length} sources · log: eval/out/${outFile.pathname.split("/").pop()}`);
const groups: Group[] = ["offline", "ai", "ai+guardrail", "ai, guardrail failed", "rules fallback"];
for (const g of groups) report(g, rows.filter((r) => r.group === g));
const fallback = rows.filter((r) => r.group === "rules fallback").length;
if (url && fallback) console.log(`\n${fallback} answer(s) came from the built-in rules, not the AI. They are not part of any AI score above.`);
