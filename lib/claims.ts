// Offline claim splitting and quote checking.
// Used when no AI model is configured, and always used to check AI quotes word for word.

import type { Checks, Claim, ClaimKind, Risk, VerifyResult } from "./types.ts";

const RISK_BY_KIND: Record<ClaimKind, Risk> = {
  number: "high",
  quote: "high",
  citation: "high",
  date: "medium",
  name: "medium",
  causal: "medium",
  general: "low",
};

const WHY_BY_KIND: Record<ClaimKind, string> = {
  number: "Figures are the most common thing AI gets subtly wrong.",
  quote: "Words put in someone's mouth must match what they actually said.",
  citation: "AI often names studies, laws or papers that say something else, or don't exist.",
  date: "Dates and years drift easily between similar events.",
  name: "Names, titles and places get swapped between similar people and things.",
  causal: "A cause-and-effect claim needs a source that actually says so.",
  general: "A factual statement worth a quick look before you pass it on.",
};

const RISK_ORDER: Record<Risk, number> = { high: 0, medium: 1, low: 2 };

let counter = 0;
export function newId(): string {
  counter += 1;
  return `c${Date.now().toString(36)}${counter.toString(36)}`;
}

/** Normalise text so that a quote can be matched word for word, ignoring spacing, case and quote styles. */
export function normalize(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u2018\u2019\u201B\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201F\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

/** True when `quote` appears in `source` word for word (after normalising spacing, case and quote marks). */
export function quoteAppears(quote: string, source: string): boolean {
  const q = normalize(quote).replace(/^["'.\s]+|["'.\s]+$/g, "");
  if (q.length < 8) return false; // too short to count as evidence
  return normalize(source).includes(q);
}

/** Split text into sentences, keeping list items as their own lines. */
export function splitSentences(text: string): string[] {
  const lines = text
    .replace(/\r/g, "")
    .split(/\n+/)
    .map((l) => l.replace(/^\s*(?:[-*•·]|\d+[.)])\s+/, "").trim())
    .filter(Boolean);
  const out: string[] = [];
  for (const line of lines) {
    // Split on sentence ends, but not inside numbers like 3.5 or abbreviations like "U.S."
    const parts = line.split(/(?<=[.!?])\s+(?=["'(\[]?[A-Z0-9가-힣])/);
    for (const p of parts) {
      const s = p.trim();
      if (s) out.push(s);
    }
  }
  return out;
}

const NUMBER_RE = /(?:\d[\d,]*(?:\.\d+)?\s?(?:%|percent|per cent|million|billion|trillion|thousand|k\b|m\b|bn\b)|[$€£¥₩]\s?\d|\d[\d,]*\.\d+|\b\d{2,}[\d,]*\b)/i;
const YEAR_RE = /\b(1[5-9]\d{2}|20\d{2})\b|\b(january|february|march|april|may|june|july|august|september|october|november|december)\b/i;
const QUOTE_RE = /["\u201C][^"\u201D]{8,}["\u201D]|\bsaid\b|\bwrote\b|\bstated\b|\bclaimed\b/i;
const CITATION_RE = /\b(according to|study|studies|survey|report|research|paper|journal|published|law|act|regulation|section|article \d|court|ruling|found that|shows that)\b/i;
const CAUSAL_RE = /\b(because|caused?|causes|leads? to|led to|results? in|due to|therefore|reduces?|increases?|prevents?|driven (?:mainly |largely |mostly )?by|drove|thanks to|came from|attributed to)\b/i;
const NAME_RE = /\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)+\b/;
const EVAL_RE = /\b(strong|great|good|bad|impressive|successful|remarkable|amazing|excellent|poor|tough|exciting)\b/i;
const YEAR_ONLY_RE = /\b(1[5-9]\d{2}|20\d{2})\b/g;
const OPINION_RE = /^(i think|i believe|in my opinion|it depends|you (?:might|may|could|should)|consider|let me|here(?:'s| is| are)|sure|great question|overall,? it)/i;

export function classify(sentence: string): ClaimKind | null {
  const s = sentence.trim();
  if (s.length < 25 || s.endsWith("?")) return null;
  if (OPINION_RE.test(s)) return null;
  const hasNumber = NUMBER_RE.test(s.replace(YEAR_ONLY_RE, ""));
  if (QUOTE_RE.test(s)) return "quote";
  if (CITATION_RE.test(s)) return "citation";
  if (hasNumber) return "number";
  // "X had a strong 2025" is an opinion with a year in it, not a checkable fact.
  if (EVAL_RE.test(s) && !CAUSAL_RE.test(s)) return null;
  if (CAUSAL_RE.test(s)) return "causal";
  if (YEAR_RE.test(s)) return "date";
  if (NAME_RE.test(s.slice(1))) return "name";
  return null;
}

function searchHintFor(sentence: string): string {
  const keep = sentence.match(/"[^"]+"|\b[A-Z][\w-]*(?:\s+[A-Z][\w-]*)*|\d[\d,.%]*/g) ?? [];
  const hint = Array.from(new Set(keep.map((k) => k.trim()))).filter((k) => k.length > 1).slice(0, 6).join(" ");
  return hint || sentence.split(/\s+/).slice(0, 8).join(" ");
}

const QUESTION_BY_KIND: Record<ClaimKind, (t: string) => string> = {
  number: (t) => `Does the source give ${figuresOf(t).join(", ") || "this figure"}, for the same thing and the same period?`,
  quote: (t) => `Do these exact words appear in the source, said by the same person: ${quotedText(t)[0] ? `"${quotedText(t)[0]}"` : "the quoted words"}?`,
  citation: () => "Does the named report, study or law actually say this?",
  date: () => "Does the source give the same date or year for this event?",
  name: () => "Does the source name the same person, place or title?",
  causal: () => "Does the source itself say one thing caused the other, or only that both happened?",
  general: () => "Does the source state this, in substance?",
};

export function questionFor(text: string, kind: ClaimKind): string {
  return QUESTION_BY_KIND[kind](text);
}

export function blankClaim(text: string, kind: ClaimKind, context = ""): Claim {
  return {
    id: newId(),
    text,
    context,
    question: questionFor(text, kind),
    kind,
    risk: RISK_BY_KIND[kind],
    why: WHY_BY_KIND[kind],
    searchHint: searchHintFor(context && !text.includes(context) ? `${context} ${text}` : text),
    verdict: "unchecked",
    sourceUrl: "",
    sourceType: "",
    sourceExcerpt: "",
    evidenceQuote: "",
    counterQuote: "",
    fix: "",
    useFix: false,
    userGuess: "unchecked",
    checks: null,
    checkedBy: "",
    fixCheck: "",
    checkedAt: "",
    note: "",
  };
}

const PREDICTION_RE = /\b(will|would|could|might|may|likely|expected to|is set to|plans? to|should)\b/i;
const ORG_RE = /\b[A-Z][\w&-]*(?:\s+(?:[A-Z][\w&-]*|of|and|&))*\s+(?:Co\.|Inc\.|Ltd\.|Corp\.|LLC|Group|Bank|University|Institute|Agency|Ministry|Company|Foundation)/;
const PERSON_RE = /\b(?:CEO|CFO|President|Minister|Dr\.|Professor)?\s*([A-Z][a-z]+\s+[A-Z][a-z]+)\b/;
const PERSON_PRONOUN_RE = /\b(he|she|his|her)\b/i;
const THING_PRONOUN_RE = /\b(it|its|they|their|the company|the firm|the group|the business)\b/i;

/**
 * Offline splitter. Finds checkable sentences, ranks the riskiest first, notes what a vague
 * subject ("it", "the company") refers to, and sets opinions, advice and predictions aside.
 */
export function splitAnswerOffline(answer: string, max = 25): { claims: Claim[]; uncheckable: string[] } {
  const claims: Claim[] = [];
  const uncheckable: string[] = [];
  let lastOrg = "";
  let lastPerson = "";
  for (const s of splitSentences(answer)) {
    const kind = classify(s);
    const org = s.match(ORG_RE)?.[0]?.trim() ?? "";
    const person = org ? "" : (s.match(PERSON_RE)?.[1]?.trim() ?? "");
    let context = "";
    if (!org && THING_PRONOUN_RE.test(s) && lastOrg) context = lastOrg;
    else if (!person && PERSON_PRONOUN_RE.test(s) && lastPerson) context = lastPerson;
    if (kind && !(PREDICTION_RE.test(s) && kind !== "quote" && kind !== "citation" && !/\b(was|were|is|are|had|has|did)\b/i.test(s))) {
      claims.push(blankClaim(s, kind, context));
    } else if (s.length >= 25 && !s.endsWith("?")) {
      uncheckable.push(s);
    }
    if (org) lastOrg = org;
    if (person) lastPerson = person;
  }
  return { claims: sortByRisk(claims).slice(0, max), uncheckable: uncheckable.slice(0, 10) };
}

/** Claims only, riskiest first. */
export function splitOffline(answer: string, max = 25): Claim[] {
  return splitAnswerOffline(answer, max).claims;
}

export function sortByRisk<T extends { risk: Risk }>(claims: T[]): T[] {
  return claims
    .map((c, i) => ({ c, i }))
    .sort((a, b) => RISK_ORDER[a.c.risk] - RISK_ORDER[b.c.risk] || a.i - b.i)
    .map((x) => x.c);
}

export function riskFor(kind: ClaimKind): Risk {
  return RISK_BY_KIND[kind];
}

export function whyFor(kind: ClaimKind): string {
  return WHY_BY_KIND[kind];
}

const STOP = new Set(
  "the a an and or of to in on for with by at from is are was were be been it this that as its their his her they he she we you not no but than then into over about".split(
    " ",
  ),
);

function tokens(text: string): string[] {
  return normalize(text)
    .replace(/[^\p{L}\p{N}%.\s-]/gu, " ")
    .split(/\s+/)
    .map((t) => t.replace(/^[.-]+|[.-]+$/g, ""))
    .filter((t) => t && !STOP.has(t));
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60,
  seventy: 70, eighty: 80, ninety: 90, hundred: 100,
};
const QUARTER_RE = /\b(first|second|third|fourth)(?:[ -])quarter\b/g;
const QUARTERS: Record<string, string> = { first: "1", second: "2", third: "3", fourth: "4" };
const NUMBER_WORD_RE = new RegExp(`\\b(${Object.keys(NUMBER_WORDS).join("|")})\\b`, "g");

export interface Figure {
  value: string; // canonical number, scale applied ("1.2 million" -> "1200000")
  unit: string; // "%", a currency sign, or the measure word that follows ("mile", "passenger")
}

const SCALE: Record<string, number> = { thousand: 1e3, k: 1e3, million: 1e6, m: 1e6, billion: 1e9, bn: 1e9, trillion: 1e12, tn: 1e12 };
const SKIP_UNIT = new Set(["and", "or", "to", "in", "of", "the", "a", "an", "from", "on", "at", "by", "for", "with", "than", "per", "is", "was", "were", "are"]);

/** Figures in a text with scale and unit, number words ("twelve", "four thousand") turned into digits. */
const NAME_NUMBER = new Set<string>();
const CURRENCY_WORD: Record<string, string> = { pound: "£", dollar: "$", euro: "€", won: "₩", yen: "¥", usd: "$", eur: "€", gbp: "£", krw: "₩", jpy: "¥" };
const CURRENCY_CODE: Record<string, string> = { usd: "$", "us$": "$", eur: "€", gbp: "£", krw: "₩", jpy: "¥" };

export function figuresIn(text: string): Figure[] {
  // Numbers that follow a capitalised word in the original ("Lumen 8") are names, not figures.
  NAME_NUMBER.clear();
  for (const m of text.matchAll(/\b([A-Z][a-zA-Z]+) (\d{1,3})\b(?![.,]\d)(?!\s?(?:%|percent|million|billion|thousand))/g)) if (!CURRENCY_CODE[m[1].toLowerCase()]) NAME_NUMBER.add(`${m[1].toLowerCase()} ${m[2]}`);
  const t = normalize(text)
    // Currency codes before a number ("KRW 1.62 trillion", "USD 40") read as the sign.
    .replace(/(?:^|(?<=[\s(]))(usd|us\$|eur|gbp|krw|jpy)\s?(?=\d)/g, (_m, c) => CURRENCY_CODE[c])
    // A number that is part of a name ("Lumen 8", "Line 7", "Windows 11") is not a figure.
    .replace(/\b([a-z][a-z]+) (\d{1,3})\b(?![.,]\d)(?!\s?(?:%|percent|million|billion|thousand))/g, (m, w, n) =>
      /^(line|model|series|version|gen|generation|phase|route|lumen|windows|iphone|galaxy|pixel)$/.test(w) || NAME_NUMBER.has(`${w} ${n}`) ? `${w} #` : m,
    )
    // "22 cents" is $0.22; a range "£150-160 million" is £150 million to £160 million.
    .replace(/\b(\d{1,2}) cents?\b/g, (_m, n) => `$0.${n.padStart(2, "0")}`)
    .replace(/([$€£¥₩]?)(\d[\d,]*(?:\.\d+)?)\s?-\s?(\d[\d,]*(?:\.\d+)?)\s?(thousand|million|billion|trillion|bn|tn)\b/g, "$1$2 $4 to $1$3 $4")
    // Area units, so "70 m²" is not read as 70 million and never matches "70 square feet".
    .replace(/(\d)\s?(?:m2|sq\.? ?m\b|square met(?:re|er)s?)/g, "$1 sqm")
    .replace(/(\d)\s?(?:km2|sq\.? ?km\b|square kilomet(?:re|er)s?)/g, "$1 sqkm")
    .replace(/(\d)\s?(?:ft2|sq\.? ?ft\b|square f(?:ee|oo)t)/g, "$1 sqft")
    // Time units written short ("75 min", "2 hrs") read as the full word.
    .replace(/(\d)\s?(?:mins?|minutes)\b/g, "$1 minute")
    .replace(/(\d)\s?(?:hrs?|hours|h)\b/g, "$1 hour")
    .replace(/(\d)-(?=[a-z])/g, "$1 ")
    .replace(/\b(\d+)(?:st|nd|rd|th)\b/g, "$1")
    .replace(/\bq([1-4])\b/g, "$1 quarter")
    .replace(QUARTER_RE, (_m, w) => `${QUARTERS[w]} quarter`)
    .replace(NUMBER_WORD_RE, (w) => String(NUMBER_WORDS[w]))
    .replace(/\b(\d+) hundred\b/g, (_m, n) => String(Number(n) * 100));
  const re = /([$€£¥₩])?\s?(\d[\d,]*(?:\.\d+)?)(?:\s?(%|percent|per cent))?(?:\s?(thousand|million|billion|trillion|bn|tn|k|m)\b)?(?:\s?([a-z]+))?/g;
  const out: Figure[] = [];
  for (const m of t.matchAll(re)) {
    const n = Number(m[2].replace(/,/g, ""));
    if (!Number.isFinite(n)) continue;
    const value = m[4] ? String(Math.round(n * SCALE[m[4]] * 1000) / 1000) : m[2].replace(/,/g, "");
    let unit = m[1] ?? (m[3] ? "%" : "");
    if (!unit && m[5] && !SKIP_UNIT.has(m[5])) unit = m[5].replace(/(?<=[a-z]{3})s$/, "");
    unit = CURRENCY_WORD[unit] ?? (unit === "kilometer" || unit === "km" ? "kilometre" : unit === "meter" ? "metre" : unit);
    out.push({ value, unit });
  }
  return out;
}

function numbersIn(text: string): string[] {
  return figuresIn(text).map((f) => f.value);
}

/** Find the passage in the source that best matches the claim. */
export function bestPassage(claim: string, source: string): { passage: string; overlap: number } {
  const claimTokens = new Set(tokens(claim));
  if (claimTokens.size === 0) return { passage: "", overlap: 0 };
  let best = { passage: "", overlap: 0 };
  const sentences = splitSentences(source);
  // Also try pairs of sentences, since a claim often spans two.
  const windows = sentences.concat(sentences.slice(0, -1).map((s, i) => `${s} ${sentences[i + 1]}`));
  for (const w of windows) {
    const wt = new Set(tokens(w));
    let hit = 0;
    for (const t of claimTokens) if (wt.has(t)) hit += 1;
    const overlap = hit / claimTokens.size;
    // Prefer shorter windows on ties.
    if (overlap > best.overlap + 1e-9 || (Math.abs(overlap - best.overlap) < 1e-9 && w.length < best.passage.length)) {
      best = { passage: w, overlap };
    }
  }
  return best;
}


function quotedText(claim: string): string[] {
  const dbl = (claim.match(/["\u201C]([^"\u201D]{8,})["\u201D]/g) ?? []).map((q) => q.slice(1, -1));
  const sgl = [...claim.matchAll(/(?:^|[\s:])['\u2018]((?:[^'\u2019]|['\u2019](?=[a-z])){8,})['\u2019](?=[\s.,!?;]|$)/gi)].map((m) => m[1]);
  return [...dbl, ...sgl];
}

/** Sentences holding any of the figures, each with the sentence before it when that one names the subject. */
function sentencesWith(source: string, nums: string[], claim = ""): string[] {
  const sens = splitSentences(source);
  const out: string[] = [];
  sens.forEach((sen, i) => {
    const have = new Set(numbersIn(sen));
    if (!nums.some((n) => have.has(n))) return;
    const prev = i > 0 ? sens[i - 1] : "";
    if (prev && claim && !out.includes(prev) && overlapWith(claim, `${prev} ${sen}`) > overlapWith(claim, sen) + 0.15) out.push(prev);
    if (!out.includes(sen)) out.push(sen);
  });
  return out;
}

function overlapWith(claim: string, text: string): number {
  const ct = new Set(tokens(claim));
  if (ct.size === 0) return 0;
  const tt = new Set(tokens(text));
  let hit = 0;
  for (const t of ct) if (tt.has(t)) hit += 1;
  return hit / ct.size;
}

const YEAR_NUM = /^(1[5-9]\d{2}|20\d{2})$/;

/** Figures as written in the claim, for display ("18%", "$42.6 million"). Bare years are left out. */
export function figuresOf(text: string): string[] {
  const raw = text.match(/[$€£¥₩]?\s?\d[\d,]*(?:\.\d+)?\s?(?:%|percent|million|billion|thousand)?/gi) ?? [];
  return raw.map((r) => r.trim().replace(/[,.]+$/, "")).filter((r) => !YEAR_NUM.test(r.replace(/,/g, "")));
}

/** Every figure in the claim (other than a bare year) appears in the source. null when the claim has no figures. Checked by code, because models are weak at numbers. */
export function figuresInSource(claim: string, source: string): boolean | null {
  const nums = numbersIn(claim).filter((n) => !YEAR_NUM.test(n));
  if (nums.length === 0) return null;
  const have = new Set(numbersIn(source));
  return nums.every((n) => have.has(n));
}

function unitAfter(text: string, num: string): string {
  return figuresIn(text).find((f) => f.value === num)?.unit ?? "";
}

const MEASURES = new Set(["%", "$", "€", "£", "¥", "₩", "mile", "kilometre", "kilometer", "km", "metre", "meter", "m", "feet", "foot", "kg", "kilogram", "pound", "lb", "hour", "minute", "second", "day", "week", "month", "year", "inch", "centimetre", "cm", "gram", "litre", "liter", "euro", "dollar", "won", "yen", "tonne", "ton", "kilo", "milligram", "mg", "mile", "acre", "hectare", "square", "degree", "mph", "kph", "watt", "gb", "tb", "mb", "hz", "quarter", "sqm", "sqkm", "sqft"]);

/** A figure in the claim whose number is in the source but with a different measure (340 miles vs 340 km). */
export function unitClash(claim: string, source: string): string {
  const src = figuresIn(source);
  for (const f of figuresIn(claim)) {
    if (!MEASURES.has(f.unit)) continue;
    const same = src.filter((x) => x.value === f.value);
    if (same.length && same.every((x) => MEASURES.has(x.unit) && x.unit !== f.unit)) return `${f.value} ${f.unit} vs ${f.value} ${same[0].unit}`;
  }
  return "";
}

const NEG_RE = /\b(not|no|never|without|none|neither|nor|isn't|doesn't|don't|didn't|won't|wasn't|aren't)\b/i;

/** The source sentence closest to the claim says "not" while the claim doesn't (or the other way round). */
function polarityClash(claim: string, source: string): string {
  let best = "";
  let bestO = 0;
  for (const sen of splitSentences(source)) {
    const o = overlapWith(claim, sen);
    if (o > bestO) { best = sen; bestO = o; }
  }
  if (bestO < 0.5) return "";
  return NEG_RE.test(best) !== NEG_RE.test(claim) ? best : "";
}

const SCOPE_RE = /\b(all|every|everyone|only|always|never|none|no one|entire|whole|any)\b/gi;

/** Scope words in the claim ("all", "only", "never") that the evidence doesn't share. */
function scopeGap(claim: string, evidence: string): string[] {
  const ev = normalize(evidence);
  return Array.from(new Set((claim.match(SCOPE_RE) ?? []).map((w) => w.toLowerCase()))).filter((w) => !new RegExp(`\\b${w}\\b`).test(ev));
}

/** Proper names in the claim (not its first word) that never appear in the source. */
function missingNames(claim: string, source: string): string[] {
  const src = normalize(source);
  const names = claim.slice(1).match(/\b[A-Z][a-z]{2,}\b/g) ?? [];
  return names.filter((n) => !src.includes(n.toLowerCase()));
}

/** Smallest change that makes a contradicted figure match the source: swap each wrong figure for the source's figure with the same unit. */
export function suggestFix(claim: string, passage: string, years = false): string {
  const keep = (n: string) => (years ? YEAR_NUM.test(n) : !YEAR_NUM.test(n));
  const claimNums = numbersIn(claim).filter(keep);
  const passageNums = numbersIn(passage).filter((n) => keep(n) && !claimNums.includes(n));
  let fixed = claim;
  let changed = false;
  for (const n of claimNums) {
    if (numbersIn(passage).includes(n)) continue;
    const unit = unitAfter(claim, n);
    const swap = passageNums.find((p) => unitAfter(passage, p) === unit);
    if (!swap) continue;
    const pattern = new RegExp(`(^|[^\\d.,])${n.replace(/[.]/g, "\\.")}(?![\\d])`);
    if (pattern.test(fixed)) {
      fixed = fixed.replace(pattern, (_m, pre) => `${pre}${swap}`);
      changed = true;
    }
  }
  return changed ? fixed : "";
}

const DOWN_WORDS = /\b(fell|fall|falls|dropped|drop|drops|declined|decline|declines|decreased|decrease|shrank|shrunk|lower|cut|halved)\b/i;
const STEADY_WORDS = /\b(unchanged|kept|held|steady|flat|maintained|stayed)\b/i;
const UP_WORDS = /\b(rose|rise|rises|grew|grow|grows|increased|increase|increases|climbed|jumped|higher|doubled|tripled|expanded)\b/i;

/** The claim and the passage describe a change in opposite (or no) directions. */
function directionConflict(claim: string, text: string): string {
  const cDown = DOWN_WORDS.test(claim), cUp = UP_WORDS.test(claim);
  if (cDown === cUp) return "";
  // Judge the clause that talks about the same thing: the one holding the claim's figure, or sharing most words with it.
  const clauses = text.split(/[.;,]\s|\b(?:as|while|but|whereas|although|after)\b/i).map((c) => c.trim()).filter(Boolean);
  const figs = numbersIn(claim).filter((n) => !YEAR_NUM.test(n));
  const withFig = clauses.filter((c) => figs.some((f) => numbersIn(c).includes(f)));
  const pool = withFig.length ? withFig : clauses;
  const passage = pool.reduce((best, c) => (overlapWith(claim, c) > overlapWith(claim, best) ? c : best), pool[0] ?? text);
  const pDown = DOWN_WORDS.test(passage), pUp = UP_WORDS.test(passage), pSteady = STEADY_WORDS.test(passage);
  const said = cDown ? "went down" : "went up";
  if (cDown && pUp && !pDown) return `The claim says it ${said}, but the matching passage says it went up.`;
  if (cUp && pDown && !pUp) return `The claim says it ${said}, but the matching passage says it went down.`;
  if (pSteady && !pUp && !pDown) return `The claim says it ${said}, but the matching passage says it stayed the same.`;
  return "";
}

/** A sentence in the source that points the other way from the claim, if the best match supports it. */
function counterEvidence(claim: string, source: string, best: string): string {
  const down = DOWN_WORDS.test(claim);
  const up = UP_WORDS.test(claim);
  if (!down && !up) return "";
  for (const sen of splitSentences(source)) {
    if (sen === best || overlapWith(claim, sen) < 0.3) continue;
    if ((down && UP_WORDS.test(sen) && !DOWN_WORDS.test(sen)) || (up && DOWN_WORDS.test(sen) && !UP_WORDS.test(sen))) return sen;
  }
  return "";
}

function result(
  verdict: VerifyResult["verdict"],
  quote: string,
  explanation: string,
  claim: string,
  source: string,
  fix = "",
): VerifyResult {
  const checks: Checks = {
    quoteLock: quote ? splitSentences(quote).every((q) => q.length < 8 || quoteAppears(q, source)) : null,
    figures: figuresInSource(claim, source),
    grounding: null,
    groundingThreshold: null,
    groundingFailed: false,
    judgesAgree: null,
  };
  return {
    verdict,
    quote,
    quoteFound: Boolean(quote),
    counterQuote: verdict === "supported" ? counterEvidence(claim, source, quote) : "",
    fix,
    explanation,
    checks,
    mode: "offline",
  };
}

/**
 * Offline check of one claim against a pasted source excerpt.
 * Conservative: it only says "supported" when the key words and every figure are in the source,
 * and the evidence it shows is always copied from the source itself.
 */
export function verifyOffline(claim: string, source: string): VerifyResult {
  const { passage, overlap } = bestPassage(claim, source);
  const r = (v: VerifyResult["verdict"], q: string, e: string, f = "") => result(v, q, e, claim, source, f);

  // 1. Direct quotes: the quoted words themselves must be in the source.
  const quotes = quotedText(claim);
  if (quotes.length > 0) {
    const missing = quotes.filter((q) => !quoteAppears(q, source));
    if (missing.length === 0) {
      const sen = splitSentences(source).find((x) => quoteAppears(quotes[0], x)) ?? passage;
      const unnamed = missingNames(claim.replace(/["\u201C\u2018'][^"\u201D\u2019']*["\u201D\u2019']/g, ""), source);
      if (unnamed.length) return r("not_found", sen, `The quoted words are in the source, but ${unnamed.join(", ")} is not, so check who said them.`);
      return r("supported", sen, "The quoted words appear word for word in the source.");
    }
    // The source quotes the same person saying something else.
    const names = claim.match(/\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)+/g) ?? [];
    const quoted = splitSentences(source).find((x) => /["\u201C\u2018'][^"\u201D\u2019]{8,}["\u201D\u2019']/.test(x) && names.some((n) => x.includes(n)));
    if (quoted) {
      return r("contradicted", quoted, `The source quotes ${names.find((n) => quoted.includes(n))} saying something else. The words "${missing[0]}" are not in it.`);
    }
    if (passage && overlap >= 0.4) {
      return r("contradicted", passage, `The source does not contain the quoted words "${missing[0]}". The closest passage says something different.`);
    }
    return r("not_found", "", `The quoted words "${missing[0]}" are not in this excerpt.`);
  }

  // 2. Figures: every number in the claim (other than a bare year) must appear in the source.
  const allNums = numbersIn(claim);
  const claimNums = allNums.filter((n) => !YEAR_NUM.test(n));
  const sourceNums = new Set(numbersIn(source));
  const missingYears = allNums.filter((n) => YEAR_NUM.test(n) && !sourceNums.has(n));
  if (missingYears.length > 0 && passage && overlap >= 0.4) {
    const otherYears = numbersIn(passage).filter((n) => YEAR_NUM.test(n) && !allNums.includes(n));
    if (otherYears.length > 0) {
      return r("contradicted", passage, `The claim says ${missingYears.join(", ")}, but the matching passage in the source says ${otherYears.join(", ")}.`, suggestFix(claim, passage, true));
    }
  }
  const clash = unitClash(claim, source);
  if (clash) return r("contradicted", passage, `The figure matches but the unit doesn't: ${clash}.`);
  const keyNums = claimNums.length > 0 ? claimNums : allNums; // a bare year counts when it is the only figure
  if (keyNums.length > 0) {
    const missing = claimNums.filter((n) => !sourceNums.has(n));
    const evidence = missing.length === 0 && missingYears.length === 0 ? sentencesWith(source, keyNums, claim).join(" ") : "";
    if (evidence && overlapWith(claim, evidence) >= 0.5) {
      const turn = directionConflict(claim, evidence);
      if (turn) return r("contradicted", evidence, turn);
      const flipped = polarityClash(claim, evidence);
      if (flipped) return r("contradicted", flipped, "The matching sentence in the source says the opposite (it has a \"not\" that the claim doesn't, or the other way round).");
      const scope = scopeGap(claim, evidence);
      const unnamed = missingNames(claim, source);
      if (scope.length || unnamed.length || overlapWith(claim, evidence) < 0.6) {
        const why = scope.length
          ? `The figures match, but the source doesn't say "${scope.join('", "')}".`
          : unnamed.length
            ? `The figures match, but ${unnamed.join(", ")} isn't in the source.`
            : "The figures match, but the wording around them differs. Read it to confirm.";
        return r("not_found", evidence, why);
      }
      return r("supported", evidence, `Every figure in the claim (${keyNums.join(", ")}) appears in the source next to the same subject. Read it to confirm the meaning matches.`);
    }
    if (missing.length > 0 && passage && overlap >= 0.4) {
      // Only call it wrong when the source gives a different figure for the same kind of thing (same unit).
      const swaps = missing.flatMap((m) => {
        const u = unitAfter(claim, m);
        return figuresIn(passage).filter((f) => !YEAR_NUM.test(f.value) && !claimNums.includes(f.value) && f.unit === u && (u !== "" || (overlap >= 0.6 && Number(f.value) / Number(m) < 10 && Number(m) / Number(f.value) < 10))).map((f) => f.value);
      });
      if (swaps.length > 0) {
        return r("contradicted", passage, `The claim says ${missing.join(", ")}, but the matching passage in the source says ${Array.from(new Set(swaps)).join(", ")}.`, suggestFix(claim, passage));
      }
    }
  }

  // 3. Direction: the claim says something fell while the source says it rose, or the other way round.
  if (passage && overlap >= 0.4) {
    const turn = directionConflict(claim, passage);
    if (turn) return r("contradicted", passage, turn);
  }

  // 4. The matching sentence says the opposite ("does not include").
  const flip = polarityClash(claim, source);
  if (flip) return r("contradicted", flip, "The matching sentence in the source says the opposite (it has a \"not\" that the claim doesn't, or the other way round).");

  // 5. Word overlap alone never counts as "supported": "ceded to A" and "ceded to B" share every word that matters.
  if (passage && overlap >= 0.3) {
    return r("not_found", passage, "The built-in rules can't confirm this one. The closest passage is highlighted for you to judge.");
  }
  return r("not_found", "", "Nothing in this excerpt matches the claim. Try a different source or a longer excerpt.");
}

/** Summary used for the receipt. */
export function tally(claims: Pick<Claim, "verdict">[]) {
  const t = { supported: 0, contradicted: 0, not_found: 0, unchecked: 0 };
  for (const c of claims) t[c.verdict] += 1;
  return t;
}

/**
 * Which sentences of the answer were turned into a claim or set aside as opinion, and which were not.
 * A sentence the splitter skipped never gets a verdict, so the user must see it rather than assume it was checked.
 */
export function coverage(answer: string, claims: Pick<Claim, "text">[], setAside: string[]) {
  const words = (s: string) => new Set(normalize(s).match(/[\p{L}\p{N}%$€£¥₩.,]+/gu) ?? []);
  const items = [...claims.map((c) => c.text), ...setAside].map(words);
  // Very short lines and questions ("Sure!", "Want more detail?") hold no checkable fact.
  const sentences = splitSentences(answer).filter((s) => !s.endsWith("?") && (s.match(/[\p{L}\p{N}]+/gu) ?? []).length >= 4);
  const missed: string[] = [];
  for (const s of sentences) {
    const w = words(s);
    const covered = items.some((it) => {
      if (it.size === 0) return false;
      let shared = 0;
      for (const x of it) if (w.has(x)) shared += 1;
      // A claim usually keeps the answer's wording, so most of its words appear in the sentence it came from.
      return shared / it.size >= 0.6 && shared >= Math.min(3, it.size);
    });
    if (!covered) missed.push(s);
  }
  return { sentences: sentences.length, covered: sentences.length - missed.length, missed };
}
