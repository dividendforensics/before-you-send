// Checks done by code, not by the model, on top of the AI's verdict.
import { figuresIn, normalize } from "./claims.ts";

const YEAR_NUM = /^(1[5-9]\d{2}|20\d{2})$/;
const SCALES = [1, 1e3, 1e6, 1e9, 1e12];

/** "6.9 percentage points" in the claim when the source has "6.9%" (or the other way round): a different quantity. */
export function percentPointClash(claim: string, source: string): string {
  const c = normalize(claim);
  const s = normalize(source);
  const ppIn = (t: string) => new Set([...t.matchAll(/(\d+(?:\.\d+)?)\s?(?:percentage[- ]points?|pp\b|points?\b)/g)].map((m) => m[1]));
  const pctIn = (t: string) => new Set([...t.matchAll(/(\d+(?:\.\d+)?)\s?(?:%|percent\b|per cent\b)/g)].map((m) => m[1]));
  const cPP = ppIn(c);
  const sPP = ppIn(s);
  const cPct = pctIn(c);
  const sPct = pctIn(s);
  for (const n of cPP) if (!sPP.has(n) && sPct.has(n)) return `${n} percentage points vs ${n}%`;
  // A change "by N%" in the claim when the source only has "N percentage points".
  for (const m of c.matchAll(/\b(?:rose|fell|grew|dropped|declined|increased|decreased|went up|went down|up|down|higher|lower|by)\s(?:by\s)?(\d+(?:\.\d+)?)\s?(?:%|percent\b|per cent\b)/g)) {
    const n = m[1];
    if (sPP.has(n) && !sPct.has(n)) return `${n}% vs ${n} percentage points`;
  }
  return "";
}

// ---- Arithmetic the AI shows for figures the source doesn't state directly ----

/** Evaluates + - * / and brackets on plain numbers. Returns null for anything else. */
export function evalArithmetic(expr: string): number | null {
  const src = expr
    .toLowerCase()
    .replace(/\b(?:thousand|million|billion|trillion|bn|m|k|percent|per cent|pp|points?)\b/g, "")
    .replace(/[$€£¥₩%]/g, "")
    .replace(/,(?=\d{3}\b)/g, "").replace(/[×x]/g, "*").replace(/÷/g, "/").replace(/\s+/g, "");
  if (!/^[\d.+\-*/()]+$/.test(src)) return null;
  let i = 0;
  const peek = () => src[i];
  function num(): number | null {
    const m = /^\d+(?:\.\d+)?/.exec(src.slice(i));
    if (!m) return null;
    i += m[0].length;
    return Number(m[0]);
  }
  function factor(): number | null {
    if (peek() === "-") {
      i++;
      const f = factor();
      return f === null ? null : -f;
    }
    if (peek() === "(") {
      i++;
      const v = expression();
      if (peek() !== ")") return null;
      i++;
      return v;
    }
    return num();
  }
  function term(): number | null {
    let v = factor();
    while (v !== null && (peek() === "*" || peek() === "/")) {
      const op = src[i++];
      const r = factor();
      if (r === null) return null;
      v = op === "*" ? v * r : v / r;
    }
    return v;
  }
  function expression(): number | null {
    let v = term();
    while (v !== null && (peek() === "+" || peek() === "-")) {
      const op = src[i++];
      const r = term();
      if (r === null) return null;
      v = op === "+" ? v + r : v - r;
    }
    return v;
  }
  const v = expression();
  return v !== null && i === src.length && Number.isFinite(v) ? v : null;
}

/** Numbers written in the source, both as written and scaled ("4.3", "121", "121000000"). */
function sourceNumbers(source: string): Set<string> {
  const out = new Set<string>();
  for (const f of figuresIn(source)) out.add(String(Number(f.value)));
  for (const m of normalize(source).matchAll(/\d[\d,]*(?:\.\d+)?/g)) out.add(String(Number(m[0].replace(/,/g, ""))));
  // "25% off" or "50% more" may be written as 0.25, 0.75, 1.5 in a calculation.
  for (const f of figuresIn(source)) {
    if (f.unit !== "%") continue;
    const p = Number(f.value) / 100;
    for (const v of [p, 1 + p, 1 - p]) out.add(String(Math.round(v * 1e6) / 1e6));
  }
  for (const [w, v] of [["half", 0.5], ["third", 1 / 3], ["quarter", 0.25], ["double", 2], ["twice", 2], ["triple", 3]] as const) {
    if (new RegExp(`\\b${w}`).test(normalize(source))) { out.add(String(v)); out.add(String(1 + v)); }
  }
  return out;
}

/** Operands allowed in a calculation besides source numbers: 100 (for percentages) and small counts. */
const FREE_OPERANDS = new Set(["100", "1", "2", "3", "4", "12", "1000"]);

export interface Calculation {
  expression: string;
  result: string;
}

/** Calculations whose every operand is a number in the source and whose result is computed correctly. Returns their values. */
export function recompute(calcs: Calculation[], source: string): { expression: string; value: number | null }[] {
  const have = sourceNumbers(source);
  return calcs.slice(0, 6).map((c) => {
    const ops = evalOperands(c.expression);
    const ok = ops.length > 0 && ops.every((o) => have.has(String(Number(o))) || FREE_OPERANDS.has(String(Number(o))));
    return { expression: c.expression.slice(0, 120), value: ok ? evalArithmetic(c.expression) : null };
  });
}

function evalOperands(expr: string): string[] {
  return expr.replace(/,(?=\d{3}\b)/g, "").match(/\d+(?:\.\d+)?/g) ?? [];
}

export function checkedResults(calcs: Calculation[], source: string): number[] {
  const have = sourceNumbers(source);
  const out: number[] = [];
  for (const c of calcs.slice(0, 6)) {
    const ops = c.expression.replace(/,(?=\d{3}\b)/g, "").match(/\d+(?:\.\d+)?/g) ?? [];
    if (!ops.length || !ops.every((o) => have.has(String(Number(o))) || FREE_OPERANDS.has(String(Number(o))))) continue;
    const v = evalArithmetic(c.expression);
    if (v === null) continue;
    out.push(v);
  }
  return out;
}

/** True when a claimed number matches a computed one, allowing the claim's own rounding and any scale word. */
function matches(claimed: number, computed: number, hedge: Hedge): boolean {
  for (const s of SCALES) {
    for (const v of [computed * s, computed / s]) {
      if (withinHedge(claimed, v, hedge)) return true;
    }
  }
  return false;
}

type Hedge = "exact" | "about" | "nearly" | "over" | "under";

function withinHedge(claimed: number, actual: number, hedge: Hedge): boolean {
  if (claimed === 0) return Math.abs(actual) < 1e-9;
  // Allowed rounding: the claim's own precision (12.4 → 0.05; 30 → 0.5; 30,000 → 500 when written round).
  const digits = String(claimed).split(".")[1]?.length ?? 0;
  const step = digits ? 10 ** -digits : Math.abs(claimed) >= 1000 && claimed % 1000 === 0 ? 10 ** (String(Math.abs(claimed)).match(/0+$/)?.[0].length ?? 0) : 1;
  const rel = Math.abs(actual - claimed) / Math.abs(claimed);
  switch (hedge) {
    case "exact":
      return Math.abs(actual - claimed) <= step / 2 + 1e-9;
    case "about":
      return Math.abs(actual - claimed) <= step / 2 + 1e-9 || rel <= 0.05;
    case "nearly":
      return actual <= claimed + step / 2 && rel <= 0.06;
    case "over":
      return actual > claimed && rel <= 0.25;
    case "under":
      return actual < claimed && rel <= 0.25;
  }
}

const HEDGE_RE = /\b(about|around|roughly|approximately|approx\.?|some|close to|nearly|almost|just under|just over|more than|over|above|less than|under|below)\s+$/;
function hedgeOf(before: string): Hedge {
  const m = HEDGE_RE.exec(before);
  if (!m) return "exact";
  const w = m[1];
  if (/nearly|almost|just under/.test(w)) return "nearly";
  if (/more than|over|above|just over/.test(w)) return "over";
  if (/less than|under|below/.test(w)) return "under";
  return "about";
}

const FRACTIONS: [RegExp, number][] = [
  [/\b(?:a |one )?half\b/, 50],
  [/\btwo[- ]thirds\b/, 66.67],
  [/\b(?:a |one[- ])third\b/, 33.33],
  [/\bthree[- ]quarters\b/, 75],
  [/\b(?:a |one[- ])quarter\b/, 25],
  [/\bthree[- ]fifths\b/, 60],
  [/\btwo[- ]fifths\b/, 40],
  [/\b(?:a |one[- ])fifth\b/, 20],
  [/\b(?:a |one[- ])tenth\b/, 10],
  [/\bone in (two|three|four|five|six|seven|eight|nine|ten)\b/, -1],
];
const WORD_N: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

/** Shares written in words ("nearly half", "about one in five"), as a percent with the hedge before them. */
export function wordShares(claim: string): { pct: number; hedge: Hedge; text: string }[] {
  const t = normalize(claim);
  const out: { pct: number; hedge: Hedge; text: string }[] = [];
  for (const [re, pct] of FRACTIONS) {
    const g = new RegExp(re.source, "g");
    for (const m of t.matchAll(g)) {
      // "a quarter" after first/second/third/fourth is a period, not a share; "half" in "first half" too.
      const before = t.slice(0, m.index);
      if (/\b(first|second|third|fourth|last|next|previous|final|1|2|3|4)[\s-]+$/.test(before)) continue;
      if (/^[\s-]+(year|yearly|term)\b/.test(t.slice((m.index ?? 0) + m[0].length))) continue;
      const value = pct === -1 ? 100 / WORD_N[m[1]] : pct;
      out.push({ pct: value, hedge: hedgeOf(before), text: m[0] });
    }
  }
  return out;
}

export interface FigureCheck {
  /** Every figure and word share in the claim is in the source or follows from checked arithmetic. */
  allAccounted: boolean;
  /** A word share or figure that checked arithmetic shows to be wrong ("nearly half" when it is 42.3%). */
  wrong: string;
  /** At least one figure in the claim equals the result of checked arithmetic. */
  computed: boolean;
}

/**
 * Accounts for each figure in the claim: either it is written in the source (with its unit), or it equals
 * the result of one of the AI's calculations, which code recomputes from source numbers only.
 */
export function accountFigures(claim: string, source: string, calcs: Calculation[], quote = ""): FigureCheck {
  const results = checkedResults(calcs, source);
  // Only real arithmetic (with an operator) counts as working a figure out, not a number copied as is.
  const opResults = checkedResults(calcs.filter((c) => /\d\s*[-+*/×÷]\s*[\d(]/.test(c.expression)), source);
  const srcValues = new Set(figuresIn(source).map((f) => String(Number(f.value))));
  const norm = normalize(claim);
  let allAccounted = true;
  let wrong = "";
  let computed = false;
  for (const f of figuresIn(claim)) {
    // A bare 4-digit number is a year, unless written with a thousands comma ("1,720 short").
    if (YEAR_NUM.test(f.value) && !norm.includes(`${f.value[0]},${f.value.slice(1)}`)) continue;
    const v = Number(f.value);
    if (opResults.some((r) => matches(v, r, hedgeFor(norm, f.value)))) computed = true;
    if (srcValues.has(String(v))) continue;
    // Find how the figure is hedged in the claim text.
    const raw = f.value;
    const hedge = hedgeFor(norm, raw);
    if (results.some((r) => matches(v, r, hedge))) continue;
    allAccounted = false;
  }
  for (const s of wordShares(claim)) {
    const pcts = results.flatMap((r) => [r, r * 100]).filter((r) => r > 0 && r <= 100);
    // A share that the deciding quote writes as a percent ("Women made up 54%") also accounts for "just over half".
    const written = (quote ? figuresIn(quote) : []).filter((f) => f.unit === "%").map((f) => Number(f.value));
    if (written.some((r) => withinHedge(s.pct, r, s.hedge === "exact" ? "about" : s.hedge))) continue;
    if (pcts.some((r) => withinHedge(s.pct, r, s.hedge === "exact" ? "about" : s.hedge))) { computed = true; continue; }
    allAccounted = false;
    // Arithmetic was shown and none of it fits the words: the share is wrong.
    if (pcts.length && !wrong) wrong = `"${s.text}" doesn't fit ${pcts.map((p) => `${Math.round(p * 10) / 10}%`).join(" or ")}`;
  }
  return { allAccounted, wrong, computed };
}

function hedgeFor(norm: string, value: string): Hedge {
  // Look for the number as written (with or without thousands commas) and read the words before it.
  const n = Number(value);
  for (const m of norm.matchAll(/[$€£¥₩]?\s?\d[\d,]*(?:\.\d+)?/g)) {
    const num = Number(m[0].replace(/[^\d.]/g, ""));
    if (SCALES.some((s) => Math.abs(num * s - n) < 1e-6 * Math.max(1, n))) return hedgeOf(norm.slice(0, m.index));
  }
  return "exact";
}

/**
 * A change between two percentages written the wrong way: "rose 10.6 percentage points" when 47% → 52% is
 * 5 points (10.6% relative), or "fell 1.1%" when the rate fell 1.1 points. Only when the source doesn't state the figure.
 */
export function changeKindClash(claim: string, source: string): string {
  const c = normalize(claim);
  const srcPct = figuresIn(source).filter((f) => f.unit === "%").map((f) => Number(f.value));
  const srcVals = new Set(figuresIn(source).map((f) => Number(f.value)));
  const near = (a: number, b: number, n: string) => Math.abs(a - b) <= 0.5 * 10 ** -((n.split(".")[1]?.length ?? 0)) + 1e-9;
  const diffs: number[] = [];
  const rels: number[] = [];
  for (const a of srcPct) for (const b of srcPct) if (a !== b) { diffs.push(Math.abs(a - b)); rels.push((Math.abs(a - b) / b) * 100); }
  for (const m of c.matchAll(/(\d+(?:\.\d+)?)\s?(?:percentage[- ]points?|pp\b)/g)) {
    const n = Number(m[1]);
    if (srcVals.has(n)) continue;
    if (diffs.some((d) => near(d, n, m[1]))) continue;
    if (rels.some((r) => near(r, n, m[1]))) return `${m[1]} is the relative change in %, not percentage points`;
  }
  for (const m of c.matchAll(/\b(?:rose|fell|grew|dropped|declined|increased|decreased|climbed|slipped|up|down|by)\s(?:by\s)?(\d+(?:\.\d+)?)\s?(?:%|percent\b|per cent\b)/g)) {
    const n = Number(m[1]);
    if (srcVals.has(n)) continue;
    if (rels.some((r) => near(r, n, m[1]))) continue;
    if (diffs.some((d) => near(d, n, m[1]))) return `${m[1]} is a change in percentage points, not ${m[1]}%`;
  }
  return "";
}

const CODE_RE = /^[a-z]{1,4}-?\d{1,4}[a-z]?$/;
const NOT_CODE = /^(q[1-4]|h[12]|fy\d+|cy\d+|co2|m[23]|km[23]|cm[23]|ft[23]|mm[23]|n95|p[0-9]{2}th)$/;
/** Product or model codes as written in capitals in the original text (P40, LQ-7, A3), not units like m² or periods like Q3. */
function codesOf(original: string): Set<string> {
  return new Set([...original.matchAll(/\b[A-Z]{1,4}-?\d{1,4}[A-Za-z]?\b/g)].map((m) => m[0].toLowerCase()).filter((t) => !NOT_CODE.test(t)));
}
const NUM_TOKEN = /^([$€£¥₩]?)(\d[\d,]*(?:\.\d+)?)(%?)$/;

function tokens(text: string): string[] {
  return normalize(text).replace(/[(),;:]/g, " ").split(/\s+/).map((t) => t.replace(/[.,]+$/, "")).filter(Boolean);
}

/**
 * A figure tied to the wrong product or code: "the P40 costs $39" when the source says "$39 for the P20 and $49
 * for the P40". Flags it when, in the same source sentence, another figure of the same kind sits closer to the
 * claim's code, and the claim's figure sits closer to a code the claim doesn't name.
 */
export function misattributed(claim: string, source: string): string {
  const ct = tokens(claim);
  const claimCodes = codesOf(claim);
  const srcCodes = codesOf(source);
  const codes = ct.filter((t) => CODE_RE.test(t) && claimCodes.has(t));
  const nums = ct.map((t) => NUM_TOKEN.exec(t)).filter((m): m is RegExpExecArray => Boolean(m) && !YEAR_NUM.test(m![2]));
  if (!codes.length || !nums.length) return "";
  for (const sen of source.split(/(?<=[.!?])\s+/)) {
    const st = tokens(sen);
    for (const code of codes) {
      const ci = st.indexOf(code);
      if (ci < 0) continue;
      for (const n of nums) {
        const kind = (m: RegExpExecArray) => `${m[1]}${m[3]}`;
        const at = st.findIndex((t) => { const m = NUM_TOKEN.exec(t); return m && m[2].replace(/,/g, "") === n[2].replace(/,/g, "") && kind(m) === kind(n); });
        if (at < 0) continue;
        const others = st.map((t, i) => ({ m: NUM_TOKEN.exec(t), i })).filter((o) => o.m && o.i !== at && kind(o.m) === kind(n) && !YEAR_NUM.test(o.m[2]));
        const closerOther = others.some((o) => Math.abs(o.i - ci) < Math.abs(at - ci));
        const otherCodes = st.map((t, i) => ({ t, i })).filter((o) => srcCodes.has(o.t) && !codes.includes(o.t));
        const closerCode = otherCodes.some((o) => Math.abs(o.i - at) < Math.abs(ci - at));
        if (closerOther && closerCode) return `${n[0]} goes with ${otherCodes.sort((a, b) => Math.abs(a.i - at) - Math.abs(b.i - at))[0].t.toUpperCase()} in the source, not ${code.toUpperCase()}`;
      }
    }
  }
  return "";
}

const HIGH = /\b(fastest|highest|largest|biggest|greatest|most|strongest|steepest|top|best)\b/;
const LOW = /\b(slowest|lowest|smallest|least|weakest|worst)\b/;

/** "The fastest growth" when the AI's first (the claim's own) recomputed figure isn't the largest of those it compared. */
export function superlativeClash(claim: string, work: { expression: string; value: number | null }[]): string {
  const c = normalize(claim);
  const hi = HIGH.test(c);
  const lo = LOW.test(c);
  if (hi === lo) return "";
  const vals = work.map((w) => w.value);
  if (vals.length < 2 || vals.some((v) => v === null)) return "";
  const [own, ...rest] = vals as number[];
  const beaten = hi ? rest.some((v) => v > own) : rest.some((v) => v < own);
  if (!beaten) return "";
  const best = hi ? Math.max(...rest) : Math.min(...rest);
  return `the claim's item works out to ${Math.round(own * 10) / 10}, but another works out to ${Math.round(best * 10) / 10}`;
}
