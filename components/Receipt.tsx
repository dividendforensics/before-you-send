"use client";

import { useEffect, useState } from "react";
import { guardrailState, type Checks, type SourceType, type Verdict } from "@/lib/types";
import { tally } from "@/lib/claims";
import { correctedAnswer } from "@/lib/highlight";

export interface SavedClaim {
  text: string;
  verdict: Verdict;
  sourceUrl: string;
  sourceType: SourceType;
  evidenceQuote: string;
  counterQuote: string;
  fix: string; // accepted correction, "" if none
  fixCheck?: "" | "ai" | "figures"; // how that correction was checked
  checks: Checks | null;
  checkedBy?: "" | "ai" | "rules" | "you";
  checkedAt: string;
  note: string;
}

export interface SavedReceipt {
  id: string;
  at: string;
  answer: string;
  claims: SavedClaim[];
  uncheckable: string[];
  notCovered?: string[]; // sentences of the answer that were never turned into a claim
}

const MARK: Record<Verdict, string> = { supported: "✓", contradicted: "✗", not_found: "?", unchecked: "–" };

/** A "supported" reached by the rules alone only means the figures match: it is shown as provisional, never as a plain green. */
function provisional(c: Pick<SavedClaim, "verdict" | "checkedBy">): boolean {
  return c.verdict === "supported" && c.checkedBy === "rules";
}
function markOf(c: Pick<SavedClaim, "verdict" | "checkedBy">): string {
  return provisional(c) ? "≈" : MARK[c.verdict];
}
function colorOf(c: Pick<SavedClaim, "verdict" | "checkedBy">): string {
  if (provisional(c)) return "#b45309";
  return c.verdict === "supported" ? "#15803d" : c.verdict === "contradicted" ? "#b91c1c" : c.verdict === "not_found" ? "#b45309" : "#64748b";
}
/** Counts for the receipt: rule-only matches are kept apart from confirmed ones. */
export function receiptTally(claims: SavedClaim[]) {
  const t = tally(claims);
  const figuresOnly = claims.filter(provisional).length;
  return { ...t, supported: t.supported - figuresOnly, figuresOnly };
}
/** One line on the Bedrock grounding check across the AI-checked claims: on, off, or failed. */
function guardrailSummary(claims: SavedClaim[]): string {
  const ai = claims.filter((c) => c.checkedBy === "ai" && c.checks);
  if (!ai.length) return "";
  const s = ai.map((c) => guardrailState(c.checks));
  const ok = s.filter((x) => x === "ok").length;
  const failed = s.filter((x) => x === "failed").length;
  if (failed) return `Bedrock grounding check failed on ${failed} of ${ai.length} AI-checked claim(s).`;
  if (ok) return `Bedrock grounding check ran on ${ok} of ${ai.length} AI-checked claim(s).`;
  return "Bedrock grounding check was not set up.";
}
const SOURCE_WORD: Record<SourceType, string> = { "": "", original: "original source", secondhand: "secondhand source", unsure: "source not vetted" };

/** Plain-text receipt: anyone can repeat the check from the source link and the exact quote. */
export function receiptText(r: SavedReceipt): string {
  const t = receiptTally(r.claims);
  const lines = [
    `Checked before sending · ${new Date(r.at).toLocaleString()}`,
    `${t.supported} matched the source${t.figuresOnly ? ` · ${t.figuresOnly} figures match, meaning not checked` : ""} · ${t.contradicted} corrected or wrong · ${t.not_found} not in the source · ${t.unchecked} not checked`,
    "",
  ];
  r.claims.forEach((c, i) => {
    const by = c.checkedBy === "you" ? " (my own reading)" : provisional(c) ? " (figures match, meaning not checked)" : "";
    lines.push(`${markOf(c)} ${c.fix || c.text}${by}`);
    if (c.fix) lines.push(`   Corrected from: ${c.text}${c.fixCheck === "figures" ? " (correction's figures checked, meaning not)" : ""}`);
    if (c.evidenceQuote) lines.push(`   Source says: "${c.evidenceQuote}"`);
    if (c.sourceUrl) lines.push(`   Source [${i + 1}]${c.sourceType ? ` (${SOURCE_WORD[c.sourceType]})` : ""}: ${c.sourceUrl}`);
    if (c.note) lines.push(`   Note: ${c.note}`);
  });
  if (r.uncheckable.length) lines.push("", `${r.uncheckable.length} opinion, advice or prediction sentence(s) were not checked.`);
  if (r.notCovered?.length) lines.push(`${r.notCovered.length} sentence(s) were not turned into a claim and were not checked.`);
  const g = guardrailSummary(r.claims);
  if (g) lines.push(g);
  lines.push("", "Each verdict needs its quote to appear word for word in the source (spacing, case and quote marks aside). Checked with Before You Send.");
  return lines.join("\n");
}

const FP = "Fingerprint: sha256:";

/** SHA-256 of the receipt text, so anyone can tell later whether a pasted receipt was edited. */
export async function fingerprint(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text.replace(/\r\n/g, "\n").trimEnd());
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Checks a receipt pasted back in: "unchanged", "edited", or "no fingerprint". */
export async function checkReceipt(pasted: string): Promise<"unchanged" | "edited" | "missing"> {
  const text = pasted.replace(/\r\n/g, "\n").trimEnd();
  const at = text.lastIndexOf(FP);
  if (at < 0) return "missing";
  const claimed = text.slice(at + FP.length).trim().split(/\s/)[0].toLowerCase();
  const body = text.slice(0, at);
  return (await fingerprint(body)) === claimed ? "unchanged" : "edited";
}

function wrap(g: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/);
  const out: string[] = [];
  let line = "";
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (g.measureText(test).width > maxWidth && line) {
      out.push(line);
      line = w;
    } else line = test;
  }
  if (line) out.push(line);
  return out;
}

function drawCard(r: SavedReceipt): string {
  const t = receiptTally(r.claims);
  const W = 1080;
  const H = 1350;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext("2d");
  if (!g) return "";
  g.fillStyle = "#0f172a";
  g.fillRect(0, 0, W, H);
  g.fillStyle = "#f8fafc";
  g.fillRect(48, 48, W - 96, H - 96);
  g.fillStyle = "#1d4ed8";
  g.font = "700 30px system-ui, sans-serif";
  g.fillText("BEFORE YOU SEND", 110, 140);
  g.fillStyle = "#475569";
  g.font = "400 26px system-ui, sans-serif";
  g.fillText(`Checked against the original · ${new Date(r.at).toLocaleDateString()}`, 110, 186);
  const total = r.claims.length || 1;
  const boxes: [string, number, string][] = [
    ["matched", t.supported, "#15803d"],
    ["wrong", t.contradicted, "#b91c1c"],
    ["unconfirmed", t.not_found + t.figuresOnly, "#b45309"],
  ];
  boxes.forEach(([label, n, color], i) => {
    const x = 110 + i * 290;
    g.fillStyle = color;
    g.font = "700 110px system-ui, sans-serif";
    g.fillText(String(n), x, 350);
    g.font = "500 28px system-ui, sans-serif";
    g.fillText(label, x, 396);
  });
  g.fillStyle = "#e2e8f0";
  g.fillRect(110, 440, W - 220, 20);
  let x = 110;
  for (const [, n, color] of boxes) {
    const w = ((W - 220) * n) / total;
    g.fillStyle = color;
    g.fillRect(x, 440, w, 20);
    x += w;
  }
  let y = 530;
  g.font = "400 27px system-ui, sans-serif";
  for (const c of r.claims.slice(0, 6)) {
    if (y > H - 220) break;
    g.fillStyle = colorOf(c);
    g.font = "700 27px system-ui, sans-serif";
    g.fillText(markOf(c), 110, y);
    g.fillStyle = "#0f172a";
    g.font = "400 27px system-ui, sans-serif";
    const lines = wrap(g, c.fix || c.text, W - 290).slice(0, 2);
    lines.forEach((l, i) => g.fillText(i === 1 && wrap(g, c.fix || c.text, W - 290).length > 2 ? `${l}…` : l, 150, y + i * 36));
    y += lines.length * 36 + 26;
  }
  g.fillStyle = "#64748b";
  g.font = "400 22px system-ui, sans-serif";
  g.fillText(`${r.claims.length} claims · ${r.claims.length - t.unchecked} checked · quotes locked to the source`, 110, H - 110);
  return canvas.toDataURL("image/png");
}

export default function Receipt({ receipt, onRestart }: { receipt: SavedReceipt; onRestart: () => void }) {
  const [copied, setCopied] = useState("");
  const [warned, setWarned] = useState(false);
  const [fp, setFp] = useState("");
  const [pasted, setPasted] = useState("");
  const [checkResult, setCheckResult] = useState<"" | "unchanged" | "edited" | "missing">("");
  const t = receiptTally(receipt.claims);
  const wrong = receipt.claims.filter((c) => c.verdict === "contradicted");
  const unfixed = wrong.filter((c) => !c.fix);
  const fixed = receipt.claims.filter((c) => c.fix);
  const singleSource = new Set(receipt.claims.map((c) => c.sourceUrl).filter(Boolean)).size === 1;
  const body = receiptText(receipt);
  useEffect(() => {
    let live = true;
    fingerprint(body).then((h) => live && setFp(h)).catch(() => live && setFp(""));
    return () => {
      live = false;
    };
  }, [body]);
  const text = fp ? `${body}\n${FP}${fp}` : body;
  const corrected = correctedAnswer(receipt.answer, fixed.map((c) => ({ text: c.text, fix: c.fix })));
  // What the copied answer still carries that nobody confirmed.
  const openItems =
    unfixed.length + t.not_found + t.unchecked + t.figuresOnly + fixed.filter((c) => c.fixCheck === "figures").length + (receipt.notCovered?.length ?? 0);

  async function copy(what: "receipt" | "answer") {
    if (what === "answer" && openItems > 0 && !warned) {
      setWarned(true);
      return;
    }
    try {
      await navigator.clipboard.writeText(what === "receipt" ? text : corrected.text);
      setCopied(what);
      setTimeout(() => setCopied(""), 2000);
    } catch {
      setCopied("");
    }
  }

  function download() {
    const url = drawCard(receipt);
    if (!url) return;
    const a = document.createElement("a");
    a.href = url;
    a.download = `before-you-send-${receipt.id}.png`;
    a.click();
  }

  const title =
    unfixed.length > 0
      ? `Fix ${unfixed.length} thing${unfixed.length > 1 ? "s" : ""} before you send`
      : t.not_found + t.unchecked + t.figuresOnly + (receipt.notCovered?.length ?? 0) > 0
        ? fixed.length > 0
          ? `${fixed.length} fixed, but some claims are still unconfirmed`
          : "Nothing wrong found, but some claims are unconfirmed"
        : fixed.length > 0
          ? `Ready to send, with ${fixed.length} fix${fixed.length > 1 ? "es" : ""}`
          : "Ready to send";

  return (
    <section className="card receipt">
      <h2>{title}</h2>
      <div className="tally">
        <div className="t ok">
          <b>{t.supported}</b>matched
        </div>
        <div className="t bad">
          <b>{t.contradicted}</b>wrong
        </div>
        <div className="t nf">
          <b>{t.not_found + t.figuresOnly}</b>unconfirmed
        </div>
        <div className="t un">
          <b>{t.unchecked}</b>not checked
        </div>
      </div>
      {unfixed.length > 0 && (
        <ul className="fix">
          {unfixed.map((c, i) => (
            <li key={i}>
              <span>{c.text}</span>
              {c.note && <em> · {c.note}</em>}
              {c.evidenceQuote && <blockquote>Source: {c.evidenceQuote}</blockquote>}
            </li>
          ))}
        </ul>
      )}
      {(receipt.notCovered?.length ?? 0) > 0 && (
        <p className="note">
          {receipt.notCovered!.length} sentence{receipt.notCovered!.length === 1 ? " was" : "s were"} never turned into a claim, so{" "}
          {receipt.notCovered!.length === 1 ? "it has" : "they have"} no verdict: {receipt.notCovered!.map((m) => `“${m}”`).join(", ")}
        </p>
      )}
      {singleSource && receipt.claims.length > 1 && (
        <p className="note">Every claim was checked against one source. If it matters, confirm the key figures in a second one.</p>
      )}
      {fixed.length > 0 && (
        <>
          <h3>
            Your answer, with {corrected.applied} correction{corrected.applied === 1 ? "" : "s"}
          </h3>
          {corrected.missed.length > 0 && (
            <p className="note">
              {corrected.missed.length === 1 ? "One correction" : `${corrected.missed.length} corrections`} couldn&apos;t be placed in your answer
              automatically. Fix {corrected.missed.length === 1 ? "it" : "them"} by hand: {corrected.missed.map((m) => `“${m}”`).join(", ")}
            </p>
          )}
          <div className="side-by-side">
            <div>
              <h4>What the AI wrote</h4>
              <pre className="receipt-text light">{receipt.answer}</pre>
            </div>
            <div>
              <h4>After checking</h4>
              <pre className="receipt-text light">{corrected.text}</pre>
            </div>
          </div>
          {warned && openItems > 0 && (
            <p className="note" role="alert">
              This answer still has {openItems} part{openItems === 1 ? "" : "s"} nobody confirmed (unconfirmed claims, unchecked
              sentences or corrections checked by figures only). Copy it only if you&apos;ve read those yourself.
            </p>
          )}
          <button className="primary" type="button" onClick={() => copy("answer")}>
            {copied === "answer" ? "Copied" : warned && openItems > 0 ? "Copy anyway" : "Copy corrected answer"}
          </button>
        </>
      )}
      <h3>Paste this under your message</h3>
      <pre className="receipt-text">{text}</pre>
      <div className="row gap wrap">
        <button className={fixed.length ? "ghost" : "primary"} type="button" onClick={() => copy("receipt")}>
          {copied === "receipt" ? "Copied" : "Copy receipt"}
        </button>
        <button className="ghost" type="button" onClick={download}>
          Download receipt card
        </button>
        <button className="ghost" type="button" onClick={onRestart}>
          Check another answer
        </button>
      </div>
      <details className="verify-receipt">
        <summary>Was a receipt changed after it was made?</summary>
        <p className="note">
          The last line of every receipt is a fingerprint of the text above it. Paste a receipt here: if anyone edited a verdict, a quote or a
          source, the fingerprint no longer matches. Nothing is sent anywhere; the check runs in your browser.
        </p>
        <textarea
          rows={5}
          value={pasted}
          onChange={(e) => {
            setPasted(e.target.value);
            setCheckResult("");
          }}
          placeholder="Paste a receipt"
        />
        <button className="ghost" type="button" onClick={async () => setCheckResult(await checkReceipt(pasted))} disabled={!pasted.trim()}>
          Check receipt
        </button>
        {checkResult && (
          <p className="note" role="status">
            {checkResult === "unchanged"
              ? "Unchanged: this receipt is exactly as the app made it."
              : checkResult === "edited"
                ? "Changed: this receipt was edited after it was made."
                : "No fingerprint found: this receipt can't be checked."}
          </p>
        )}
      </details>
    </section>
  );
}
