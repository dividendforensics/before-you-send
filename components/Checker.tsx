"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Claim, SourceType, SplitResult, Verdict, VerifyResult } from "@/lib/types";
import { LIMITS } from "@/lib/types";
import { coverage, tally } from "@/lib/claims";
import { findSpan, pieces, type Span } from "@/lib/highlight";
import { EXAMPLE_ANSWER, EXAMPLE_SOURCE, EXAMPLE_SOURCE_URL } from "@/lib/example";
import Receipt, { type SavedReceipt } from "./Receipt";

type Step = "paste" | "check" | "receipt";

const KIND_LABEL: Record<Claim["kind"], string> = {
  number: "Figure",
  date: "Date",
  quote: "Quote",
  citation: "Source cited",
  name: "Who / what",
  causal: "Cause and effect",
  general: "Fact",
};

export const VERDICT_LABEL: Record<Verdict, string> = {
  unchecked: "Not checked",
  supported: "Matches source",
  contradicted: "Source says otherwise",
  not_found: "Not in this source",
};

const SOURCE_LABEL: Record<Exclude<SourceType, "">, string> = {
  original: "The original (report, paper, law, the person's own words)",
  secondhand: "Someone reporting on it",
  unsure: "Not sure",
};

const HISTORY_KEY = "bys.history.v2";
const SAVE_KEY = "bys.saveReceipts";

/** Things that often should not leave a company: shown as a warning before the text is sent for checking. */
const SENSITIVE: [RegExp, string][] = [
  [/[\w.+-]+@[\w-]+\.[\w.]+/, "an email address"],
  [/(?:\+?\d[\d\s-]{8,}\d)/, "a phone or account number"],
  [/\b(?:\d{4}[\s-]?){3}\d{4}\b/, "a card number"],
  [/\b(confidential|internal only|do not (?:share|forward|distribute)|privileged|under embargo|nda)\b/i, "a confidential marking"],
  [/\b(password|api[_ -]?key|secret key|access token)\b/i, "a password or key"],
];
export function sensitiveHints(text: string): string[] {
  return SENSITIVE.filter(([re]) => re.test(text)).map(([, label]) => label);
}

export default function Checker() {
  const [step, setStep] = useState<Step>("paste");
  const [answer, setAnswer] = useState("");
  const [claims, setClaims] = useState<Claim[]>([]);
  const [uncheckable, setUncheckable] = useState<string[]>([]);
  const [mode, setMode] = useState<"ai" | "offline" | null>(null);
  const [status, setStatus] = useState<{ ai: boolean; grounding: boolean; aiFailed: boolean; groundingFailed: boolean } | null>(null);
  const [guessFirst, setGuessFirst] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [isExample, setIsExample] = useState(false);
  const [history, setHistory] = useState<SavedReceipt[]>([]);
  const [saveReceipts, setSaveReceipts] = useState(true);
  const [limited, setLimited] = useState(false);
  const [claimsMs, setClaimsMs] = useState<number | null>(null);
  const topRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch("/api/status")
      .then((r) => r.json())
      .then((s) =>
        setStatus({
          ai: Boolean(s.ai),
          grounding: Boolean(s.grounding),
          aiFailed: s.last?.ai?.state === "failed",
          groundingFailed: s.last?.grounding?.state === "failed",
        }),
      )
      .catch(() => setStatus({ ai: false, grounding: false, aiFailed: false, groundingFailed: false }));
    try {
      setHistory(JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "[]"));
      setSaveReceipts(localStorage.getItem(SAVE_KEY) !== "no");
    } catch {
      setHistory([]);
    }
  }, []);

  function changeSaving(on: boolean) {
    setSaveReceipts(on);
    try {
      localStorage.setItem(SAVE_KEY, on ? "yes" : "no");
      if (!on) localStorage.removeItem(HISTORY_KEY);
    } catch {
      /* storage blocked */
    }
    if (!on) setHistory([]);
  }

  function clearHistory() {
    try {
      localStorage.removeItem(HISTORY_KEY);
    } catch {
      /* storage blocked */
    }
    setHistory([]);
  }

  const counts = useMemo(() => tally(claims), [claims]);
  const checked = claims.length - counts.unchecked;
  const cover = useMemo(() => (claims.length ? coverage(answer, claims, uncheckable) : null), [answer, claims, uncheckable]);
  const hints = useMemo(() => sensitiveHints(answer), [answer]);

  async function findClaims() {
    setError("");
    setBusy(true);
    const started = performance.now();
    try {
      const res = await fetch("/api/claims", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answer }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Something went wrong.");
      const result = data as SplitResult;
      if (result.claims.length === 0) {
        setError("No checkable facts found. This answer may be mostly opinion, advice or predictions.");
        return;
      }
      setClaimsMs(performance.now() - started);
      setClaims(result.claims);
      setUncheckable(result.uncheckable ?? []);
      setMode(result.mode);
      setLimited(Boolean(result.limited));
      setStep("check");
      topRef.current?.scrollIntoView({ behavior: "smooth" });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  function update(id: string, patch: Partial<Claim>) {
    setClaims((cs) => cs.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  }

  function loadExample() {
    setAnswer(EXAMPLE_ANSWER);
    setIsExample(true);
  }

  function finish() {
    const receipt: SavedReceipt = {
      id: `r${Date.now().toString(36)}`,
      at: new Date().toISOString(),
      answer,
      claims: claims.map((c) => ({
        text: c.text,
        verdict: c.verdict,
        sourceUrl: c.sourceUrl,
        sourceType: c.sourceType,
        evidenceQuote: c.evidenceQuote,
        counterQuote: c.counterQuote,
        fix: c.useFix ? c.fix : "",
        fixCheck: c.useFix ? c.fixCheck : "",
        checks: c.checks,
        checkedBy: c.checkedBy,
        checkedAt: c.checkedAt,
        note: c.note,
      })),
      uncheckable,
      notCovered: cover?.missed ?? [],
    };
    const next = [receipt, ...(saveReceipts ? history : [])].slice(0, 10);
    setHistory(next);
    if (saveReceipts) {
      try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
      } catch {
        /* storage full or blocked: the receipt still shows */
      }
    }
    setStep("receipt");
    topRef.current?.scrollIntoView({ behavior: "smooth" });
  }

  function restart() {
    setStep("paste");
    setAnswer("");
    setClaims([]);
    setUncheckable([]);
    setMode(null);
    setLimited(false);
    setIsExample(false);
    setError("");
    if (!saveReceipts) setHistory([]);
  }

  return (
    <div ref={topRef}>
      <ol className="steps" aria-label="Progress">
        <li className={step === "paste" ? "on" : "done"}>1. Paste</li>
        <li className={step === "check" ? "on" : step === "receipt" ? "done" : ""}>2. Check</li>
        <li className={step === "receipt" ? "on" : ""}>3. Send with receipts</li>
      </ol>

      {step === "paste" && (
        <section className="card">
          <h2>Paste the AI answer you&apos;re about to send</h2>
          <p className="muted">
            We pull out every checkable fact, riskiest first, and set opinions and predictions aside. Nothing is stored on
            our server.
          </p>
          {status?.ai && (
            <p className="note">
              In AI mode, the answer and any source you paste are sent to Amazon Bedrock (AWS) to be checked. Don&apos;t paste
              confidential work material unless your organization allows that.
            </p>
          )}
          <textarea
            value={answer}
            onChange={(e) => {
              setAnswer(e.target.value.slice(0, LIMITS.answerChars));
              setIsExample(false);
            }}
            placeholder="Paste an answer from ChatGPT, Gemini, Copilot or any AI..."
            rows={10}
            aria-label="AI answer"
          />
          {hints.length > 0 && (
            <p className="note" role="status">
              This text seems to include {hints.join(", ")}. Remove it before checking if it shouldn&apos;t leave your
              organization.
            </p>
          )}
          <div className="row">
            <span className="muted small">
              {answer.length.toLocaleString()} / {LIMITS.answerChars.toLocaleString()}
            </span>
            <div className="row gap">
              <button className="ghost" onClick={loadExample} type="button">
                Try an example
              </button>
              <button className="primary" onClick={findClaims} disabled={busy || answer.trim().length < 20} type="button">
                {busy ? "Finding claims..." : "Find the claims"}
              </button>
            </div>
          </div>
          {status && !status.ai && (
            <p className="note">Offline mode: claims are found and compared with built-in rules. Connect Amazon Bedrock for AI checks.</p>
          )}
          {status?.aiFailed && (
            <p className="note">The last AI check failed, so checks may fall back to the built-in rules. The app owner should look at the Bedrock setup.</p>
          )}
          {status?.groundingFailed && (
            <p className="note">The Bedrock grounding check is set up but its last call failed, so verdicts are missing their second judge.</p>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </section>
      )}

      {step === "check" && (
        <>
          <section className="card sticky">
            <div className="row">
              <div>
                <strong>
                  {checked} of {claims.length} checked
                </strong>
                <span className="muted small">
                  {" "}
                  · found by {mode === "ai" ? "AI" : "built-in rules"}
                  {claimsMs !== null && ` in ${(claimsMs / 1000).toFixed(1)} s`}
                </span>
              </div>
              <div className="row gap">
                <button className="ghost" onClick={restart} type="button">
                  Start over
                </button>
                <button className="primary" onClick={finish} type="button" disabled={checked === 0}>
                  Make my receipt
                </button>
              </div>
            </div>
            <div
              className="bar"
              role="progressbar"
              aria-label="Checked claims"
              aria-valuemin={0}
              aria-valuemax={claims.length}
              aria-valuenow={checked}
            >
              <span className="ok" style={{ width: `${(counts.supported / claims.length) * 100}%` }} />
              <span className="bad" style={{ width: `${(counts.contradicted / claims.length) * 100}%` }} />
              <span className="nf" style={{ width: `${(counts.not_found / claims.length) * 100}%` }} />
            </div>
            <label className="toggle">
              <input type="checkbox" checked={guessFirst} onChange={(e) => setGuessFirst(e.target.checked)} />
              Make my own call first on &quot;Check first&quot; claims
            </label>
          </section>
          {limited && (
            <p className="note">The AI is resting after a busy period, so the built-in rules found these claims. Try again in a few minutes for AI checks.</p>
          )}
          {cover && cover.missed.length > 0 && (
            <details className="card" open>
              <summary>
                <strong>
                  {cover.missed.length} of {cover.sentences} sentences weren&apos;t turned into a claim
                </strong>
                <span className="muted small"> · they get no verdict, so read them yourself</span>
              </summary>
              <ul className="plain">
                {cover.missed.map((m, i) => (
                  <li key={i}>{m}</li>
                ))}
              </ul>
            </details>
          )}
          {claims.map((c, i) => (
            <ClaimCard
              key={c.id}
              claim={c}
              index={i}
              previous={claims.slice(0, i).reverse().find((p) => p.sourceExcerpt.trim().length >= 20) ?? null}
              onChange={(p) => update(c.id, p)}
              example={isExample}
              guessFirst={guessFirst && c.risk === "high"}
            />
          ))}
          {uncheckable.length > 0 && (
            <details className="card">
              <summary>
                <strong>{uncheckable.length} not checkable</strong>
                <span className="muted small"> · opinions, advice and predictions get no verdict</span>
              </summary>
              <ul className="plain">
                {uncheckable.map((u, i) => (
                  <li key={i}>{u}</li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}

      {step === "receipt" && history[0] && <Receipt receipt={history[0]} onRestart={restart} />}

      {step === "paste" && (
        <section className="card">
          <label className="toggle">
            <input type="checkbox" checked={saveReceipts} onChange={(e) => changeSaving(e.target.checked)} />
            Keep my last 10 receipts in this browser
          </label>
          {history.length > 0 && (
            <button className="ghost" type="button" onClick={clearHistory}>
              Delete all saved receipts
            </button>
          )}
        </section>
      )}

      {step === "paste" && history.length > 0 && (
        <section className="card">
          <h2>Your recent receipts</h2>
          <p className="muted small">Kept only in this browser. Answers and quotes are saved with them.</p>
          <ul className="history">
            {history.map((h) => {
              const t = tally(h.claims);
              return (
                <li key={h.id}>
                  <span>{new Date(h.at).toLocaleString()}</span>
                  <span>
                    {t.supported} ✓ · {t.contradicted} ✗ · {t.not_found} ? · {t.unchecked} skipped
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

function ClaimCard({
  claim,
  index,
  previous,
  onChange,
  example,
  guessFirst,
}: {
  claim: Claim;
  index: number;
  previous: Claim | null;
  onChange: (p: Partial<Claim>) => void;
  example: boolean;
  guessFirst: boolean;
}) {
  const [open, setOpen] = useState(index === 0);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<VerifyResult | null>(null);
  const [error, setError] = useState("");
  const [ms, setMs] = useState<number | null>(null);
  // A verdict belongs to the exact source text it was checked against. If the source changes while a check
  // is running, that check is cancelled and any late answer is thrown away.
  const excerptNow = useRef(claim.sourceExcerpt);
  excerptNow.current = claim.sourceExcerpt;
  const inflight = useRef<{ id: number; ctrl: AbortController } | null>(null);
  const seq = useRef(0);

  const hidden = guessFirst && result !== null && claim.userGuess === "unchecked";

  async function check() {
    inflight.current?.ctrl.abort();
    const id = ++seq.current;
    const ctrl = new AbortController();
    inflight.current = { id, ctrl };
    const sent = claim.sourceExcerpt;
    setBusy(true);
    setError("");
    const started = performance.now();
    try {
      const res = await fetch("/api/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ claim: claim.text, context: claim.context, excerpt: sent }),
        signal: ctrl.signal,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Something went wrong.");
      // Ignore the answer if a newer check started or the source changed after this one was sent.
      if (inflight.current?.id !== id || excerptNow.current !== sent) return;
      const r = data as VerifyResult;
      setMs(performance.now() - started);
      setResult(r);
      onChange({
        verdict: r.verdict,
        evidenceQuote: r.quoteFound ? r.quote : "",
        counterQuote: r.counterQuote,
        fix: r.fix,
        fixCheck: r.fix ? (r.fixCheck ?? "figures") : "",
        useFix: false,
        checks: r.checks,
        checkedBy: r.mode === "ai" ? "ai" : "rules",
        checkedAt: new Date().toISOString(),
      });
    } catch (e) {
      if (ctrl.signal.aborted) return;
      setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
    } finally {
      if (inflight.current?.id === id) {
        inflight.current = null;
        setBusy(false);
      }
    }
  }

  // A verdict belongs to the source it was checked against: changing the source clears it.
  function setSource(patch: Partial<Claim>) {
    const changed = patch.sourceExcerpt !== undefined && patch.sourceExcerpt !== claim.sourceExcerpt;
    if (changed && inflight.current) {
      inflight.current.ctrl.abort();
      inflight.current = null;
      setBusy(false);
    }
    if (changed && (claim.verdict !== "unchecked" || result)) {
      setResult(null);
      onChange({
        ...patch,
        verdict: "unchecked",
        evidenceQuote: "",
        counterQuote: "",
        fix: "",
        fixCheck: "",
        useFix: false,
        userGuess: "unchecked",
        checks: null,
        checkedBy: "",
        checkedAt: "",
      });
    } else onChange(patch);
  }

  const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(claim.searchHint)}`;
  const spans: Span[] = [];
  if (result && !hidden) {
    const forSpan = result.quote ? findSpan(claim.sourceExcerpt, result.quote) : null;
    if (forSpan) spans.push({ ...forSpan, tone: result.verdict === "supported" ? "for" : "against" });
    const against = result.counterQuote ? findSpan(claim.sourceExcerpt, result.counterQuote) : null;
    if (against) spans.push({ ...against, tone: "against" });
  }
  const shownVerdict: Verdict = hidden ? "unchecked" : claim.verdict;
  // Rules alone can match figures but not meaning, so their "supported" is worded more cautiously.
  const label = shownVerdict === "supported" && claim.checkedBy === "rules" ? "Figures match: check the meaning" : VERDICT_LABEL[shownVerdict];

  return (
    <article className={`card claim v-${shownVerdict}`}>
      <button className="claim-head" onClick={() => setOpen((o) => !o)} aria-expanded={open} type="button">
        <span className={`risk r-${claim.risk}`}>
          {claim.risk === "high" ? "Check first" : claim.risk === "medium" ? "Check" : "Quick look"}
        </span>
        <span className="kind">{KIND_LABEL[claim.kind]}</span>
        <span className="claim-text">{claim.useFix && claim.fix ? claim.fix : claim.text}</span>
        <span className={`verdict vb-${shownVerdict}`}>{label}</span>
      </button>

      {open && (
        <div className="claim-body">
          {claim.context && (
            <p className="small">
              <span className="muted">About:</span> {claim.context}
            </p>
          )}
          <p className="lookfor">
            <span>Look for</span> {claim.question}
          </p>
          <p className="muted small">{claim.why}</p>
          <div className="row gap wrap">
            <a className="ghost link" href={searchUrl} target="_blank" rel="noopener noreferrer">
              Find the original ↗
            </a>
            {example && !claim.sourceExcerpt && (
              <button
                className="ghost"
                type="button"
                onClick={() => setSource({ sourceUrl: EXAMPLE_SOURCE_URL, sourceExcerpt: EXAMPLE_SOURCE, sourceType: "original" })}
              >
                Use the example source
              </button>
            )}
            {previous && !claim.sourceExcerpt && !(example && !claim.sourceExcerpt) && (
              <button
                className="ghost"
                type="button"
                onClick={() =>
                  setSource({ sourceUrl: previous.sourceUrl, sourceExcerpt: previous.sourceExcerpt, sourceType: previous.sourceType })
                }
              >
                Use the same source as the claim above
              </button>
            )}
          </div>
          <label>
            Source link
            <input
              type="url"
              value={claim.sourceUrl}
              onChange={(e) => onChange({ sourceUrl: e.target.value })}
              placeholder="https://..."
            />
          </label>
          <fieldset className="sourcetype">
            <legend>Who published this source?</legend>
            {(Object.keys(SOURCE_LABEL) as Exclude<SourceType, "">[]).map((k) => (
              <button
                key={k}
                type="button"
                className={`chip ${claim.sourceType === k ? "chip-on" : ""}`}
                onClick={() => onChange({ sourceType: k })}
              >
                {SOURCE_LABEL[k]}
              </button>
            ))}
            {claim.sourceType === "secondhand" && (
              <p className="muted small">A report about the original can repeat the same mistake. Trace it back if you can.</p>
            )}
            {claim.sourceType === "unsure" && (
              <p className="muted small">Open a new tab and search the publisher&apos;s name to see what others say about it.</p>
            )}
          </fieldset>
          <label>
            Paste the part of the source that should back this
            <textarea
              rows={5}
              value={claim.sourceExcerpt}
              onChange={(e) => setSource({ sourceExcerpt: e.target.value.slice(0, LIMITS.excerptChars) })}
              placeholder="Copy the paragraph from the original report, article or law..."
            />
          </label>
          <div className="row gap wrap">
            <button className="primary" type="button" onClick={check} disabled={busy || claim.sourceExcerpt.trim().length < 20}>
              {busy ? "Comparing..." : "Compare with source"}
            </button>
            {!hidden && (
              <>
                <span className="muted small">Or decide yourself:</span>
                {(["supported", "contradicted", "not_found"] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    className={`chip ${claim.verdict === v ? "chip-on" : ""}`}
                    onClick={() => onChange({ verdict: v, checkedBy: "you", checkedAt: new Date().toISOString() })}
                  >
                    {VERDICT_LABEL[v]}
                  </button>
                ))}
              </>
            )}
          </div>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}

          {hidden && (
            <div className="guess">
              <p>
                <strong>Your call first.</strong> Read the source above. Does it back this claim?
              </p>
              <div className="row gap wrap">
                {(["supported", "contradicted", "not_found"] as const).map((v) => (
                  <button key={v} type="button" className="chip" onClick={() => onChange({ userGuess: v })}>
                    {VERDICT_LABEL[v]}
                  </button>
                ))}
              </div>
            </div>
          )}

          {result && !hidden && (
            <div className={`evidence e-${result.verdict}`}>
              <p>
                <strong>{result.verdict === "supported" && result.mode === "offline" ? "Figures match: check the meaning" : VERDICT_LABEL[result.verdict]}</strong>
                {claim.userGuess !== "unchecked" && (
                  <span className={claim.userGuess === result.verdict ? "agree" : "disagree"}>
                    {claim.userGuess === result.verdict ? " · Same as your call" : " · Different from your call: look again"}
                  </span>
                )}
              </p>
              <CheckRow r={result} />
              {ms !== null && (
                <p className="timing">
                  Compared in {(ms / 1000).toFixed(1)} s ({result.mode === "ai" ? "AI" : "built-in rules"}
                  {typeof result.checks?.grounding === "number" ? " + Bedrock grounding check" : ""})
                </p>
              )}
              {result.limited && (
                <p className="small muted">The AI is resting after a busy period, so the built-in rules answered this one. Try again in a few minutes.</p>
              )}
              {result.aiFailed && <p className="small muted">The AI check failed just now, so the built-in rules answered this one.</p>}
              {spans.length > 0 ? (
                <div className="source-view" aria-label="Your source, with the deciding words highlighted">
                  {pieces(claim.sourceExcerpt, spans).map((p, i) =>
                    p.tone ? (
                      <mark key={i} className={`m-${p.tone}`}>
                        {p.text}
                      </mark>
                    ) : (
                      <span key={i}>{p.text}</span>
                    ),
                  )}
                </div>
              ) : (
                result.quote && <blockquote>{result.quote}</blockquote>
              )}
              {result.counterQuote && (
                <p className="small">
                  <span className="dot against" /> Also in the source, pointing the other way: “{result.counterQuote}”
                </p>
              )}
              <p className="small">{result.explanation}</p>
              {result.fix && (
                <div className="fixbox">
                  <p className="small muted">
                    {result.fixCheck === "ai"
                      ? "Suggested correction. The AI judged it again as a new claim, and your source supports it."
                      : "Suggested correction from the built-in rules. Its figures are in your source, but its meaning wasn't checked: read it before using it."}
                  </p>
                  <p>{result.fix}</p>
                  <button
                    type="button"
                    className={`chip ${claim.useFix ? "chip-on" : ""}`}
                    onClick={() => onChange({ useFix: !claim.useFix })}
                  >
                    {claim.useFix ? "Correction used ✓" : "Use this correction"}
                  </button>
                </div>
              )}
            </div>
          )}
          <label>
            Note for the receipt (optional)
            <input
              type="text"
              value={claim.note}
              maxLength={200}
              onChange={(e) => onChange({ note: e.target.value })}
              placeholder="e.g. Report says 14%, not 18%"
            />
          </label>
        </div>
      )}
    </article>
  );
}

function CheckRow({ r }: { r: VerifyResult }) {
  const items: { label: string; state: "pass" | "fail" | "info" }[] = [];
  const c = r.checks;
  if (c.quoteLock !== null) items.push({ label: c.quoteLock ? "Quote is in your source" : "Quote not in your source", state: c.quoteLock ? "pass" : "fail" });
  if (c.figures !== null) items.push({ label: c.figures ? "Every figure is in your source" : "A figure is missing from your source", state: c.figures ? "pass" : "fail" });
  if (c.grounding !== null) {
    const need = c.groundingThreshold ?? 0.7;
    items.push({ label: `Bedrock grounding ${c.grounding.toFixed(2)} (needs ${need})`, state: c.grounding >= need ? "pass" : "fail" });
  }
  if (c.groundingFailed) items.push({ label: "Bedrock grounding check is set up but failed", state: "fail" });
  if (c.grounding === null && !c.groundingFailed) items.push({ label: "Bedrock grounding check not set up", state: "info" });
  if (c.judgesAgree !== null) items.push({ label: c.judgesAgree ? "AI and rules agree" : "AI and rules disagree", state: c.judgesAgree ? "pass" : "info" });
  items.push({ label: r.mode === "ai" ? "Checked by AI + code" : "Checked by built-in rules", state: "info" });
  return (
    <ul className="checks" aria-label="How this verdict was checked">
      {items.map((i) => (
        <li key={i.label} className={`ck-${i.state}`}>
          {i.state === "pass" ? "✓" : i.state === "fail" ? "✗" : "•"} {i.label}
        </li>
      ))}
    </ul>
  );
}
