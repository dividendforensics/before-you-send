// Runs a test set straight through lib/verify.ts (the same code the API route uses), without the web
// server or its usage limits, and reports results per error type.
//   BEDROCK_REGION=ap-southeast-2 AI_MODEL_ID=... [GUARDRAIL_ID=... GUARDRAIL_VERSION=1] \
//   node --conditions=react-server --experimental-strip-types eval/harness.ts path/to/set.json [label]
// Each test claim may carry a "type" (e.g. number, negation, true_paraphrase). Writes every answer to
// eval/out/<set>.<label>.jsonl so two runs can be compared with eval/compare.py.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { verifyClaim } from "../lib/verify.ts";

type Gold = "supported" | "contradicted" | "not_found";
interface Case { id: string; source: string; claims: { text: string; gold: Gold; type?: string }[] }

const path = process.argv[2];
const label = process.argv[3] ?? "run";
if (!path) throw new Error("Give the path of a test set.");
const data = JSON.parse(readFileSync(path, "utf8")) as { cases: Case[] };
const outDir = new URL("./out/", import.meta.url);
mkdirSync(outDir, { recursive: true });
const outFile = new URL(`./${basename(path, ".json")}.${label}.jsonl`, outDir);
writeFileSync(outFile, "");

const jobs = data.cases.flatMap((c) => c.claims.map((cl, i) => ({ key: `${c.id}#${i}`, source: c.source, ...cl })));
const concurrency = Number(process.env.BYS_CONCURRENCY ?? 4);
let next = 0;
let fallbacks = 0;
async function worker() {
  while (next < jobs.length) {
    const j = jobs[next++];
    let r = await verifyClaim(j.text, "", j.source, "ok");
    if (r.mode !== "ai") {
      // Retry once after a pause; a rules answer is never scored as an AI answer.
      await new Promise((res) => setTimeout(res, process.env.BEDROCK_REGION ? 5000 : 0));
      r = await verifyClaim(j.text, "", j.source, "ok");
    }
    if (r.mode !== "ai") fallbacks++;
    appendFileSync(
      outFile,
      `${JSON.stringify({ key: j.key, type: j.type ?? "", gold: j.gold, got: r.verdict, mode: r.mode, grounding: r.checks.grounding, arith: r.checks.arithmetic, calls: r.calls, text: j.text, why: r.explanation })}\n`,
    );
  }
}
await Promise.all(Array.from({ length: concurrency }, worker));

const rows = readFileSync(outFile, "utf8").trim().split("\n").map((l) => JSON.parse(l));
const ai = rows.filter((r) => r.mode === "ai");
const isTrue = (t: string, g: Gold) => g === "supported";
const wrong = ai.filter((r) => r.gold !== "supported");
const truths = ai.filter((r) => r.gold === "supported");
const caught = (r: { gold: Gold; got: Gold }) => r.got !== "supported"; // flagged for the user to check
const exactCaught = (r: { gold: Gold; got: Gold }) => r.got === r.gold;
console.log(`Set ${basename(path)} · label ${label} · ${ai.length}/${rows.length} answered by the AI${fallbacks ? ` (${fallbacks} rules fallbacks left out)` : ""}`);
console.log(`Wrong or unsupported claims flagged (not green): ${wrong.filter(caught).length}/${wrong.length}`);
console.log(`  with the exact verdict: ${wrong.filter(exactCaught).length}/${wrong.length}`);
console.log(`False green (wrong claim marked supported): ${wrong.filter((r) => r.got === "supported").length}/${wrong.length}`);
console.log(`True claims confirmed: ${truths.filter((r) => r.got === "supported").length}/${truths.length}`);
console.log(`True claims wrongly called contradicted (false alarm): ${truths.filter((r) => r.got === "contradicted").length}/${truths.length}`);
const types = [...new Set(ai.map((r) => r.type))].sort();
console.log("\ntype                  n  flagged exact  green");
for (const t of types) {
  const rs = ai.filter((r) => r.type === t);
  const tr = isTrue(t, rs[0].gold);
  console.log(
    `${t.padEnd(20)} ${String(rs.length).padStart(3)}  ${String(rs.filter(caught).length).padStart(7)} ${String(rs.filter(exactCaught).length).padStart(5)} ${String(rs.filter((r) => r.got === "supported").length).padStart(6)}${tr ? "  (true claims)" : ""}`,
  );
}
const calls = ai.reduce((a, r) => a + (r.calls?.judge ?? 0) + (r.calls?.fixRecheck ?? 0), 0);
console.log(`\nModel calls: ${calls} · grounding calls: ${ai.reduce((a, r) => a + (r.calls?.guardrail ?? 0), 0)}`);
