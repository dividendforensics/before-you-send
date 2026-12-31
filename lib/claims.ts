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

const SCALE: Record<string, number> = { thousand: 1e3, k: 1e3, million: 1e6, m: 1e6, billion: 1e9, bn: 1e9, trillion: 1e12, tn: 1e12, 천: 1e3, 만: 1e4, 백만: 1e6, 천만: 1e7, 억: 1e8, 조: 1e12 };
const SKIP_UNIT = new Set(["and", "or", "to", "in", "of", "the", "a", "an", "from", "on", "at", "by", "for", "with", "than", "per", "is", "was", "were", "are", "입니다", "원입니다"]);

/** Figures in a text with scale and unit, number words ("twelve", "four thousand") turned into digits. */
const NAME_NUMBER = new Set<string>();
const CURRENCY_WORD: Record<string, string> = { pound: "£", dollar: "$", euro: "€", won: "₩", yen: "¥", usd: "$", eur: "€", gbp: "£", krw: "₩", jpy: "¥", 원: "₩" };
const CURRENCY_CODE: Record<string, string> = { usd: "$", "us$": "$", eur: "€", gbp: "£", krw: "₩", jpy: "¥" };

export function figuresIn(text: string): Figure[] {
  // Numbers that follow a capitalised word in the original ("Lumen 8") are names, not figures.
  NAME_NUMBER.clear();
  for (const m of text.matchAll(/\b([A-Z][a-zA-Z]+) (\d{1,3})\b(?![.,]\d)(?!\s?(?:%|percent|million|billion|thousand))/g)) if (!CURRENCY_CODE[m[1].toLowerCase()]) NAME_NUMBER.add(`${m[1].toLowerCase()} ${m[2]}`);
  const t = normalize(text)
    // Currency codes before a number ("KRW 1.62 trillion", "USD 40") read as the sign.
    .replace(/(?:^|(?<=[\s(]))(usd|us\$|eur|gbp|krw|jpy)\s*(?=[+-]?\s*\d)/g, (_m, c) => CURRENCY_CODE[c])
    // A number that is part of a name ("Lumen 8", "Line 7", "Windows 11") is not a figure.
    .replace(/\b([a-z][a-z]+) (\d{1,3})\b(?![.,]\d)(?!\s?(?:%|percent|million|billion|thousand))/g, (m, w, n) =>
      /^(line|model|series|version|gen|generation|phase|route|lumen|windows|iphone|galaxy|pixel)$/.test(w) || NAME_NUMBER.has(`${w} ${n}`) ? `${w} #` : m,
    )
    // "22 cents" is $0.22; a range "£150-160 million" is £150 million to £160 million.
    .replace(/\b(\d{1,2}) cents?\b/g, (_m, n) => `$0.${n.padStart(2, "0")}`)
    .replace(/([$€£¥₩]?)(\d[\d,]*(?:\.\d+)?)\s?-\s?(\d[\d,]*(?:\.\d+)?)\s?(thousand|million|billion|trillion|bn|tn)\b/g, "$1$2 $4 to $1$3 $4")
    // Preserve ordinary numeric/year ranges with spaces around the dash.
    .replace(/(\d)\s*-\s*(?=\d)/g, "$1 to ")
    // Area units, so "70 m²" is not read as 70 million and never matches "70 square feet".
    .replace(/(\d)\s?(?:m2|sq\.? ?m\b|square met(?:re|er)s?)/g, "$1 sqm")
    .replace(/(\d)\s?(?:km2|sq\.? ?km\b|square kilomet(?:re|er)s?)/g, "$1 sqkm")
    .replace(/(\d)\s?(?:ft2|sq\.? ?ft\b|square f(?:ee|oo)t)/g, "$1 sqft")
    // Time units written short ("75 min", "2 hrs") read as the full word.
    .replace(/(\d)\s?(?:mins?|minutes)\b/g, "$1 minute")
    .replace(/(\d)\s?(?:hrs?|hours|h)\b/g, "$1 hour")
    .replace(/(\d)-(?=[a-z])/g, "$1 ")
    .replace(/\b(\d+)(?:st|nd|rd|th)\b/g, "$1")
    .replace(/(\d[\d,]*(?:\.\d+)?)\s*(?:%p(?![a-z])|p\.?p\.?\b|percentage\s+points?\b|퍼센트\s*포인트|퍼센트p)/gi, "$1 pctpt")
    .replace(/(\d[\d,]*(?:\.\d+)?)\s*(?:bps\b|basis\s+points?\b|bp(?![a-z]))/gi, "$1 bps")
    .replace(/\bq([1-4])\b/g, "$1 quarter")
    .replace(/([1-4])\s*분기/g, "$1 quarter")
    .replace(/(?<!\d)(1[0-2]|[1-9])\s*월/g, "$1 month")
    .replace(/(?<!\d)(3[01]|[12]\d|[1-9])\s*일/g, "$1 day")
    .replace(QUARTER_RE, (_m, w) => `${QUARTERS[w]} quarter`)
    .replace(NUMBER_WORD_RE, (w) => String(NUMBER_WORDS[w]))
    .replace(/\b(\d+) hundred\b/g, (_m, n) => String(Number(n) * 100));
  // Keep an explicit arithmetic sign before or after the currency mark.
  // A hyphen preceded by a digit/letter (e.g. 2025-2026) is a separator,
  // not a negative sign. normalize() already folds Unicode minus to '-'.
  const re = /(?:(?<![\p{L}\p{N}])(?<leading>[+-])\s*)?(?<currency>[$€£¥₩])?\s?(?:(?<![\p{L}\p{N}])(?<trailing>[+-])\s*)?(?<digits>\d[\d,]*(?:\.\d+)?)(?:\s?(?<percent>%|(?:percent|per cent)\b))?(?:\s?(?<scale>천만|백만|thousand|million|billion|trillion|bn|tn|k|m|조|억|만|천)(?![a-z]))?(?:\s?(?<measure>[a-z]+|원|명|개))?/gu;
  const out: Figure[] = [];
  for (const m of t.matchAll(re)) {
    const g = m.groups!;
    const magnitude = Number(g.digits.replace(/,/g, ""));
    if (!Number.isFinite(magnitude)) continue;
    const negative = (g.leading === "-" || g.trailing === "-") && magnitude !== 0;
    const n = negative ? -magnitude : magnitude;
    const value = g.scale ? String(Math.round(n * SCALE[g.scale] * 1000) / 1000) : (negative ? "-" : "") + g.digits.replace(/,/g, "");
    let unit = g.currency ?? (g.percent ? "%" : "");
    if (!unit && g.measure && !SKIP_UNIT.has(g.measure)) unit = g.measure.replace(/(?<=[a-z]{3})s$/, "");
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


// An exact quote plus a person's name somewhere else in the excerpt
// does not establish who said it. For ordinary named-speech syntax, require
// a local attribution in the evidence; other attribution forms remain manual.
function namedQuotedSpeaker(claim: string): string {
  const m = claim.match(/\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)\s+(?:said|wrote|stated|claimed)\b\s*(?:that\s+)?[:,]?\s*["“'‘]/);
  return m?.[1] ?? "";
}

function directlyAttributedQuote(quote: string, speaker: string, source: string): boolean {
  const escape = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const text = escape(normalize(quote).replace(/^["'.\s]+|["'.,!?;:\s]+$/g, ""));
  const person = escape(normalize(speaker));
  if (!text || !person) return false;
  const verb = "(?:said|wrote|stated|claimed)";
  const quoted = `["']${text}[.,!?;:]*["']`;
  const before = new RegExp(`\\b${person}\\s+${verb}\\b\\s*(?:that\\s+)?[:,]?\\s*${quoted}`);
  const after = new RegExp(`${quoted}\\s*[:,]?\\s*${person}\\s+${verb}\\b`);
  const norm = normalize(source);
  return before.test(norm) || after.test(norm);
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

const MEASURES = new Set(["%", "$", "€", "£", "¥", "₩", "mile", "kilometre", "kilometer", "km", "metre", "meter", "m", "feet", "foot", "kg", "kilogram", "pound", "lb", "hour", "minute", "second", "day", "week", "month", "year", "inch", "centimetre", "cm", "gram", "litre", "liter", "euro", "dollar", "won", "yen", "tonne", "ton", "kilo", "milligram", "mg", "mile", "acre", "hectare", "square", "degree", "mph", "kph", "watt", "gb", "tb", "mb", "hz", "quarter", "sqm", "sqkm", "sqft", "pctpt", "bps"]);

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
const FAIL_OUTCOME_RE = /\b(?:fail(?:s|ed|ing)?|fell\s+short|fall(?:s|ing)?\s+short|miss(?:es|ed|ing)?|short\s+of|unable|cannot|can't|couldn't|wouldn't|shouldn't|hasn't|haven't|hadn't|weren't|unmet|shortfall|refus(?:e|es|ed|ing)|reject(?:s|ed|ing)|deni(?:es|ed)|deny|declined\s+to)\b/i;
const KO_NEG_RE = /(?:지\s*않|지\s*못|않았|않는|않다|않은|못했|못한|못하|아니다|아니라|아닌|없었|없다|없는|미달|실패)/;
const hasNegation = (s: string) => NEG_RE.test(s) || FAIL_OUTCOME_RE.test(s) || KO_NEG_RE.test(s);

/** The source sentence closest to the claim says "not" while the claim doesn't (or the other way round). */
function polarityClash(claim: string, source: string): string {
  let best = "";
  let bestO = 0;
  for (const sen of splitSentences(source)) {
    const o = overlapWith(claim, sen);
    if (o > bestO) { best = sen; bestO = o; }
  }
  if (bestO < 0.5) return "";
  return hasNegation(best) !== hasNegation(claim) ? best : "";
}

const SCOPE_RE = /\b(all|every|everyone|only|always|never|none|no one|entire|whole|any)\b/gi;

/** Scope words in the claim ("all", "only", "never") that the evidence doesn't share. */
function scopeGap(claim: string, evidence: string): string[] {
  const ev = normalize(evidence);
  return Array.from(new Set((claim.match(SCOPE_RE) ?? []).map((w) => w.toLowerCase()))).filter((w) => !new RegExp(`\\b${w}\\b`).test(ev));
}

const START_SKIP = new Set([
  "the", "our", "this", "that", "these", "those", "its", "their", "his", "her",
  "great", "good", "new", "total", "annual", "quarterly", "monthly", "global",
  "revenue", "revenues", "sales", "profit", "profits", "income", "earnings",
  "loss", "losses", "growth", "headcount", "operating", "net", "gross", "free",
  "subscription", "average", "cash", "shipments", "shipment", "users", "stores",
  "over", "under", "nearly", "about", "roughly", "around", "more", "less",
  "after", "before", "during", "while", "when", "where", "both", "all", "every",
  "some", "most", "many", "each", "last", "next", "first", "second", "third",
  "fourth", "final", "recent", "preliminary", "projected", "expected", "estimated",
  "updated", "adjusted", "consolidated", "combined", "domestic", "international",
  "please", "hello", "dear", "team", "note", "summary", "update", "report",
  "according", "per", "since", "from", "with", "without", "for", "against",
  "correction", "erratum", "errata", "restatement", "revision", "amendment",
  "clarification", "retraction", "addendum", "notice", "warning", "alert",
  "however", "instead", "actually", "later", "previously", "originally",
  "initially", "subsequently", "meanwhile", "furthermore", "moreover",
  "additionally", "specifically", "notably", "overall", "finally",
  "conversely", "nonetheless", "nevertheless",
  "january", "february", "march", "april", "may", "june", "july", "august",
  "september", "october", "november", "december",
  "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec",
]);
const MONTH_WORDS = new Set([
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
  "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec",
]);
const KO_COMMON = new Set([
  "매출", "매출액", "이익", "영업이익", "순이익", "당기순이익", "손실", "영업손실",
  "순손실", "당기순손실", "손해", "흑자", "적자", "실적", "성장", "증가", "감소", "비율",
  "올해", "작년", "내년", "지난해", "금년", "이번", "당사", "자사", "회사", "기업",
  "그룹", "법인", "부문", "사업", "시장", "전체", "합계", "총액", "기준", "대비",
  "결과", "발표", "예상", "전망", "목표", "수준", "규모", "금액", "수치", "인원",
  "당기", "전년", "최근", "해당", "국내", "해외", "상반기", "하반기", "분기",
  "연간", "월간", "평균", "최대", "최소",
  "수익률", "증가율", "성장률", "가격", "판매가격", "단가", "고객", "비용",
  "지출", "원가", "부채", "자산", "현금", "예산", "세금", "마진", "이익률",
  "수주", "총매출", "순매출", "영업매출", "합산", "정정", "공시", "보고",
]);

const KO_SINGLE_SKIP = new Set([
  "그", "이", "저", "수", "것", "전", "후", "중", "내", "외", "총", "약", "각", "더", "덜", "못", "안", "잘", "큰", "새", "한", "두", "세", "네", "몇", "매", "본", "현", "구", "신", "위", "말", "초", "때",
]);

function entityNamesOf(text: string): string[] {
  const trimmed = text.trim();
  const names = [...(trimmed.slice(1).match(/\b[A-Z][a-z]{2,}\b/g) ?? [])]
    .filter((n) => !MONTH_WORDS.has(n.toLowerCase()) && !START_SKIP.has(n.toLowerCase()));
  const lead = /^([A-Z][a-z]{2,})\b/.exec(trimmed)?.[1];
  if (lead && !START_SKIP.has(lead.toLowerCase())) names.push(lead);
  for (const m of trimmed.matchAll(/([가-힣]{2,})(?:과|와)\s+([가-힣]{2,})(?:은|는|이|가|의)(?=\s|$)/g)) {
    if (!KO_COMMON.has(m[1])) names.push(m[1]);
    if (!KO_COMMON.has(m[2])) names.push(m[2]);
  }
  for (const m of trimmed.matchAll(/([가-힣]{2,})(?:은|는|이|가|의)(?=\s|$)/g)) {
    if (!KO_COMMON.has(m[1])) names.push(m[1]);
  }
  for (const m of trimmed.matchAll(/(?:^|\s)([가-힣])(?:은|는|의)(?=\s|$)/g)) {
    if (!KO_SINGLE_SKIP.has(m[1])) names.push(m[1]);
  }
  return Array.from(new Set(names));
}

/** Proper names (EN mid/leading subjects and KO topic/subject/possessive nouns) absent from the source. */
function missingNames(claim: string, source: string): string[] {
  const src = normalize(source);
  const trimmed = claim.trim();
  const names = [...(trimmed.slice(1).match(/\b[A-Z][a-z]{2,}\b/g) ?? [])];
  const lead = /^([A-Z][a-z]{2,})\b/.exec(trimmed)?.[1];
  if (lead && !START_SKIP.has(lead.toLowerCase())) names.push(lead);
  for (const m of trimmed.matchAll(/([가-힣]{2,})(?:은|는|이|가|의)(?=\s|$)/g)) {
    if (!KO_COMMON.has(m[1])) names.push(m[1]);
  }
  for (const m of trimmed.matchAll(/(?:^|\s)([가-힣])(?:은|는|의)(?=\s|$)/g)) {
    if (!KO_SINGLE_SKIP.has(m[1])) names.push(m[1]);
  }
  return Array.from(new Set(names)).filter((n) => !src.includes(n.toLowerCase()));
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
    if (!swap || Number(n) < 0 || Number(swap) < 0) continue;
    const pattern = new RegExp(`(^|[^\\d.,])${n.replace(/[.]/g, "\\.")}(?![\\d])`);
    if (pattern.test(fixed)) {
      fixed = fixed.replace(pattern, (_m, pre) => `${pre}${swap}`);
      changed = true;
    }
  }
  return changed ? fixed : "";
}

const DOWN_WORDS = /\b(?:fell|fall|falls|dropped|drop|drops|declined|decline|declines|decreased|decrease|shrank|shrunk|lower|cut|halved)\b|(?:감소|하락|줄었|줄어|축소|인하|내렸|내려|급감|위축|둔화)/i;
const STEADY_WORDS = /\b(?:unchanged|kept|held|steady|flat|maintained|stayed)\b|(?:동결|유지|변동\s*없|보합|같았|동일)/i;
const UP_WORDS = /\b(?:rose|rise|rises|grew|grow|grows|increased|increase|increases|climbed|jumped|higher|doubled|tripled|expanded)\b|(?:증가|상승|늘었|늘어|확대|인상|올랐|올라|급증|성장)/i;

/** The claim and the passage describe a change in opposite (or no) directions. */
function directionConflict(claim: string, text: string): string {
  const cDown = DOWN_WORDS.test(claim), cUp = UP_WORDS.test(claim);
  if (cDown === cUp) return "";
  // Judge the clause that talks about the same thing: the one holding the claim's figure, or sharing most words with it.
  const clauses = text.split(/[.;,]\s|\b(?:as|while|but|whereas|although|after)\b/i).map((c) => c.trim()).filter(Boolean);
  const figs = numbersIn(claim).filter((n) => !YEAR_NUM.test(n));
  const withFig = clauses.filter((c) => figs.some((f) => numbersIn(c).includes(f)));
  // A quarter or year can also be parsed as a number. Prefer the
  // clause containing the percentage over a nearby period or other metric.
  const rates = (s: string) => Array.from(s.matchAll(/(\d+(?:\.\d+)?)\s*(?:%|percent\b)/gi), m => m[1]);
  const desired = new Set(rates(claim));
  const withRate = desired.size === 1 ? clauses.filter(c => rates(c).some(r => desired.has(r))) : [];
  const pool = withRate.length ? withRate : withFig.length ? withFig : clauses;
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

// Keep the complete subject, accounting scope, period and amount in the
// signature. Only replace a single, unambiguous profit/loss metric. A
// difference in context calls for review, never a semantic auto-correction.
function stripMonthMay(text: string): string {
  return text
    .replace(/\b(?:in|during|for|of|by|since|from|before|after|through|thru|until|ending)\s+may\b/gi, " ")
    .replace(/\bmay\s+(?:\d{1,2}(?:st|nd|rd|th)?(?:,\s*|\s+))?(?:1[5-9]\d{2}|20\d{2})\b/gi, " ")
    .replace(/\b(?:[1-9]|[12]\d|3[01])(?:st|nd|rd|th)?\s+(?:of\s+)?may\b/gi, " ");
}
const PROFIT_METRIC = /\b(?:net\s+)?(?:profits?|income|earnings|loss(?:es)?)\b|(?:당기)?(?:순)?(?:이익|손실|손해)|흑자|적자/giu;
const PROFIT_LOSS_VERB = /\b(?:earned|lost)\b|(?:벌었|벌어|벌다|잃었|잃어|잃다)/giu;
const REVENUE_WORD = /\b(?:revenues?|sales)\b|매출/i;
const UNCERTAIN_RESULT = /\b(?:not|no|never|neither|nor|without|may|might|could|would|will|expected|expects?|forecast|projected|plans?|estimate[ds]?|if|assuming|denied|denies)\b|n't\b|아니|않|없|못|예상|전망|추정|예측|가능|가정|부인/i;
const FINANCIAL_VALUE = /(?:[$€£¥₩]\s*|(?:usd|us\$|eur|gbp|krw|jpy)\s+)\d[\d,]*(?:\.\d+)?(?:\s*(?:thousand|million|billion|trillion|bn|tn|k|m)\b)?|\d[\d,]*(?:\.\d+)?(?:\s*(?:thousand|million|billion|trillion|bn|tn|k|m)\b)?\s+(?:usd|eur|gbp|krw|jpy|dollars?|euros?|pounds?|won|yen)\b|\d[\d,]*(?:\.\d+)?\s*(?:조|억|만|천)?\s*(?:원|달러|유로)/gi;
const BARE_SCALED_AMOUNT = /\b\d[\d,]*(?:\.\d+)?\s*(?:thousand|million|billion|trillion|bn|tn)\b/gi;
function normalizeFinancialAmount(money: string, allowBareScaled = false): string | null {
  const compact = money.replace(/\s+/g, "");
  if (!/[1-9]/.test(compact)) return null;
  if (/[가-힣]/.test(compact)) return compact;
  const figures = figuresIn(money);
  if (figures.length === 1 && /^[$€£¥₩]$/.test(figures[0].unit)) {
    return figures[0].unit + figures[0].value;
  }
  const suffix = /\b(usd|eur|gbp|krw|jpy|dollars?|euros?|pounds?|won|yen)\b/i.exec(money);
  if (suffix && figures.length === 1) {
    const sign = CURRENCY_WORD[suffix[1].toLowerCase().replace(/s$/, "")];
    if (sign) return sign + figures[0].value;
  }
  if (allowBareScaled && figures.length === 1 && Number.isFinite(Number(figures[0].value))) {
    return figures[0].value;
  }
  return null;
}
function mentionsResult(text: string): boolean {
  const value = normalize(text);
  const hasMoney = Boolean(value.match(FINANCIAL_VALUE));
  const hasBareScaled = Boolean(value.match(BARE_SCALED_AMOUNT));
  if (hasMoney && Boolean(value.match(PROFIT_LOSS_VERB))) return true;
  return Boolean(value.match(PROFIT_METRIC)) && /\d/.test(value) &&
    (hasMoney || hasBareScaled || /\b(?:reported|earned|posted|recorded)\b|억|만원|실적|기록/.test(value));
}

function explicitProfitLossClaim(text: string): { polarity: string; signature: string } | null {
  const normalized = normalize(text).replace(/[.!?]+$/, "");
  if (UNCERTAIN_RESULT.test(stripMonthMay(normalized))) return null;
  const metrics = normalized.match(PROFIT_METRIC) ?? [];
  const amounts = normalized.match(FINANCIAL_VALUE) ?? [];
  const bareAmounts = amounts.length === 0 ? (normalized.match(BARE_SCALED_AMOUNT) ?? []) : [];
  if (metrics.length === 0 && amounts.length === 1) {
    const verbs = normalized.match(PROFIT_LOSS_VERB) ?? [];
    if (verbs.length === 1) {
      const money = amounts[0];
      const amount = normalizeFinancialAmount(money, false);
      if (!amount) return null;
      const signature = normalized
        .replace(money, () => "[amount:" + amount + "]")
        .replace(PROFIT_LOSS_VERB, () => "[verb-pl]");
      return { polarity: /lost|잃/i.test(verbs[0]) ? "loss" : "profit", signature };
    }
  }
  const useBare = amounts.length === 0 && bareAmounts.length === 1;
  if (metrics.length !== 1 || (amounts.length !== 1 && !useBare)) return null;
  const metric = metrics[0], money = useBare ? bareAmounts[0] : amounts[0];
  const loss = /loss|손실|손해|적자/.test(metric);
  const korean = /[가-힣]/.test(metric);
  if (!korean && !/\b(?:reported|recorded|posted|earned|generated|made|had|was)\b/.test(normalized)) return null;
  // Preserve modifiers such as net, operating, gross and 당기.
  const scope = metric.replace(/profits?|income|earnings|loss(?:es)?|이익|손실|손해|흑자|적자/, "");
  if (!money) return null;
  const amount = normalizeFinancialAmount(money, useBare);
  if (!amount) return null;
  const signature = normalized.replace(money, () => "[amount:" + amount + "]")
    .replace(PROFIT_METRIC, () => scope + "[metric]")
    .replace(/\b(?:a|an) (?=(?:net )?\[metric\])/g, "")
    .replace(/\[metric\] of \[amount:/g, "[metric] [amount:")
    .replace(/(\[amount:[^\]]+\])(?: in | of |의\s*|\s+)((?:net |당기순?|순)?\[metric\])/g, "$2 $1")
    .replace(/(\[metric\]|\[amount:[^\]]+\])(?:을|를)/g, "$1");
  return { polarity: loss ? "loss" : "profit", signature };
}

export function financialReview(claim: string, source: string): { verdict: "contradicted" | "not_found"; quote: string } | null {
  if (!mentionsResult(claim)) return null;
  const target = explicitProfitLossClaim(claim);
  const sentences = splitSentences(source);
  if (!target) return { verdict: "not_found", quote: "" };
  let support = "", conflict = "";
  for (const sentence of sentences) {
    const evidence = explicitProfitLossClaim(sentence);
    if (evidence?.signature !== target.signature) continue;
    if (evidence.polarity === target.polarity) support = sentence;
    else conflict = sentence;
  }
  if (conflict && !support) return { verdict: "contradicted", quote: conflict };
  if (!support && !conflict && REVENUE_WORD.test(claim) && !PROFIT_METRIC.test(claim) && target.polarity === "profit") return null;
  if (!support || conflict) return { verdict: "not_found", quote: conflict };
  return null;
}

export function explicitProfitLossContradiction(claim: string, source: string): string {
  const risk = financialReview(claim, source);
  return risk?.verdict === "contradicted" ? risk.quote : "";
}

// Numbers embedded in product names are not evidence for capabilities.
// Check named events within one clause before combining separate numeric matches.
function missingAttribution(claim: string, evidence: string): boolean {
  const property = /\d+\s+[^.?!]*?\b(?:supports?|offers?|includes?|is|has|allows?|provides?)\s+(.+)$/i.exec(claim)?.[1];
  if (property && !/\d/.test(property) && overlapWith(property, evidence) < 0.5) return true;
  const birthPlace = /\bborn\s+in\s+([A-Z][\p{L}'-]*)/u.exec(claim)?.[1];
  if (birthPlace && !tokens(evidence).includes(birthPlace.toLowerCase())) return true;
  const event = /\b([A-Z][\p{L}'-]*(?:\s+[A-Z][\p{L}'-]*)?)\s+(scored|opened the scoring|won|lost|equalized|equalised)\b/u.exec(claim);
  if (!event) return false;
  const clauses = evidence.split(/[.!?;,]\s+|\s+(?:but|while|whereas)\s+/i);
  return !clauses.some(c => normalize(c).includes(normalize(event[0])));
}

/**
 * Offline check of one claim against a pasted source excerpt.
 * Conservative: it only says "supported" when the key words and every figure are in the source,
 * and the evidence it shows is always copied from the source itself.
 */
const HEDGED_MODALITY_RE = /\b(?:may|might|could|would|will|expected|expects?|expecting|anticipate[ds]?|anticipating|forecast(?:s|ed|ing)?|projected|project(?:s|ing)?|planned|plans?|planning|estimate[ds]?|estimating|target(?:s|ed|ing)?|aim(?:s|ed|ing)?|intend(?:s|ed|ing)?|hope[ds]?|hoping|seek(?:s|ing)?|propose[ds]?|guidance|outlook|tentative|preliminary|unconfirmed|potential(?:ly)?|likely|unlikely|possible|possibly|alleged(?:ly)?|rumor(?:ed)?|hypothetical|if|assuming|denied|denies|disputed|retracted|withdrawn)\b|예상|전망|추정|예측|계획|목표|기대|예정|추산|관측|가정|부인|잠정|철회|취소/i;
const EN_MONTH_INDEX: Record<string, string> = {
  january: "1", jan: "1", february: "2", feb: "2", march: "3", mar: "3",
  april: "4", apr: "4", may: "5", june: "6", jun: "6", july: "7", jul: "7",
  august: "8", aug: "8", september: "9", sept: "9", sep: "9",
  october: "10", oct: "10", november: "11", nov: "11", december: "12", dec: "12",
};
function periodTokens(text: string): string[] {
  const n = normalize(text);
  const out = new Set<string>();
  if (/상반기|\bh1\b|\bfirst\s+half\b/i.test(n)) out.add("H1");
  if (/하반기|\bh2\b|\bsecond\s+half\b/i.test(n)) out.add("H2");
  for (const m of n.matchAll(/\bq([1-4])\b|([1-4])\s*분기|(first|second|third|fourth)[ -]quarter/gi)) {
    const q = m[1] || m[2] || QUARTERS[(m[3] || "").toLowerCase()];
    if (q) out.add(`Q${q}`);
  }
  for (const m of n.matchAll(/\b(january|february|march|april|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)\b/gi)) {
    out.add(`M${EN_MONTH_INDEX[m[1].toLowerCase()]}`);
  }
  const MONTH_MAY_RE = /\b(?:in|during|for|of|by|since|from|before|after|through|thru|until|ending|early|late|mid[- ]?)\s+may\b|\bmay(?:,\s*|\s+)(?:\d{1,2}(?:st|nd|rd|th)?(?:,\s*|\s+))?(?:1[5-9]\d{2}|20\d{2})\b|\b(?:[1-9]|[12]\d|3[01])(?:st|nd|rd|th)?\s+(?:of\s+)?may\b|\bmay\s+\d{1,2}(?:st|nd|rd|th)?\b/i;
  const trimmedOrig = text.trim();
  if (MONTH_MAY_RE.test(n) || (trimmedOrig.length > 3 && /\bMay\b/.test(trimmedOrig.slice(1)))) {
    out.add("M5");
  }
  for (const m of n.matchAll(/(?<!\d)(1[0-2]|[1-9])\s*월/g)) {
    out.add(`M${m[1]}`);
  }
  return Array.from(out);
}
const METRIC_CLASS_RULES: Array<[string, RegExp]> = [
  ["revenue", /\b(?:revenues?|sales|turnover|top[- ]line)\b|매출(?:액)?/i],
  ["expense", /\b(?:expenses?|costs?|spending|expenditures?|opex)\b|비용|지출|원가|경비|판매비|판관비/i],
  ["profit", /\b(?:profits?|income|earnings|ebit|surplus|bottom[- ]line)\b|(?:당기)?(?:순)?이익|흑자/i],
  ["loss", /\b(?:loss(?:es)?|deficit)\b|(?:당기)?(?:순)?손실|손해|적자/i],
  ["cash_flow", /\bcash[- ]flows?\b|현금흐름/i],
  ["cash", /\bcash\b(?!\s*[- ]?flows?)|현금(?!흐름)/i],
  ["debt", /\b(?:debt|liabilit(?:y|ies)|borrowings?)\b|부채|차입금/i],
  ["asset", /\bassets?\b|자산/i],
  ["capex", /\b(?:capex|capital\s+expenditures?)\b|설비투자|자본적\s*지출/i],
  ["tax", /\btax(?:es)?\b|세금|법인세/i],
  ["budget", /\bbudgets?\b|예산/i],
  ["bookings", /\bbookings?\b|수주/i],
  ["ebitda", /\bebitda\b/i],
  ["margin", /\bmargins?\b|마진|이익률/i],
  ["valuation", /\bvaluation\b|기업가치|밸류에이션/i],
  ["funding", /\bfunding\b|투자유치|조달/i],
  ["scope:gross", /\bgross\b|매출총|총이익/i],
  ["scope:net", /\bnet\b|순이익|순손실|순매출/i],
  ["scope:operating", /\boperating\b|영업/i],
  ["scope:subscription", /\bsubscription\b|구독/i],
  ["scope:recurring", /\brecurring\b|\barr\b|\bmrr\b|반복/i],
  ["scope:free", /\bfree\s+cash\b|잉여현금/i],
  ["scope:domestic", /\b(?:domestic|local|national)\b|국내|내수/i],
  ["scope:foreign", /\b(?:foreign|international|overseas|export)\b|해외|수출/i],
  ["scope:total", /\b(?:total|consolidated|combined|aggregate)\b|총매출|전체\s*매출|합산|합계/i],
];
function metricClassesOf(text: string): string[] {
  const n = normalize(text);
  const out: string[] = [];
  for (const [tag, re] of METRIC_CLASS_RULES) {
    if (re.test(n)) out.push(tag);
  }
  return Array.from(new Set(out)).sort();
}
function hasPrimaryNumeric(s: string): boolean {
  return figuresIn(s).some((f) => !YEAR_NUM.test(f.value) && f.unit !== "quarter" && f.unit !== "month" && f.unit !== "day");
}
function splitBareConjunctions(part: string): string[] {
  const tokens = part.split(/(\s+(?:and|but|yet|그리고|또한|및)\s+)/i);
  if (tokens.length < 3) return [part];
  const merged: string[] = [tokens[0].trim()];
  for (let i = 1; i + 1 < tokens.length; i += 2) {
    const conj = tokens[i];
    const cur = tokens[i + 1].trim();
    const prev = merged[merged.length - 1];
    const isBetweenRange = /\bbetween\b[^,;.]+$/i.test(prev);
    if (cur && !isBetweenRange && hasPrimaryNumeric(prev) && hasPrimaryNumeric(cur)) {
      merged.push(cur);
    } else {
      merged[merged.length - 1] = `${prev}${conj}${cur}`;
    }
  }
  return merged.filter(Boolean);
}
function splitClauses(text: string): string[] {
  const raw = text
    .split(/;\s+|,?\s+(?:while|whereas|although|though|versus|vs\.?)\s+|(?<=[가-힣0-9])(?:이고|이며|이지만|였지만|이었지만|했으나|했지만|인데|였는데|이었는데|지만)\s+|\s+(?:반면에?|하지만|그러나|그런데)\s+/i)
    .map((s) => s.trim())
    .filter(Boolean);
  const out: string[] = [];
  for (const part of raw) {
    const commaParts = part.split(/,\s+(?:(?:and|but|yet)\s+)?/i).map((s) => s.trim()).filter(Boolean);
    if (commaParts.length >= 2) {
      const merged: string[] = [commaParts[0]];
      for (let i = 1; i < commaParts.length; i += 1) {
        const prev = merged[merged.length - 1];
        const cur = commaParts[i];
        if (hasPrimaryNumeric(prev) && hasPrimaryNumeric(cur)) {
          merged.push(cur);
        } else {
          merged[merged.length - 1] = `${prev}, ${cur}`;
        }
      }
      for (const mp of merged) out.push(...splitBareConjunctions(mp));
    } else {
      out.push(...splitBareConjunctions(part));
    }
  }
  return out.length ? out : [text.trim()];
}

const CADENCE_DOC_TITLE_RE = /\b(?:annual|quarterly|monthly|weekly|daily)\s+(?:report|filing|statement|letter|review|update|memo|summary|meeting|conference|briefing|disclosure|release|guidance|outlook|presentation|deck|call)\b/gi;
const CADENCE_RULES: Array<[string, RegExp]> = [
  ["cadence:annual", /\b(?:annual(?:ly)?|yearly|per\s+year|a\s+year|yoy)\b|\/(?:yr|year)\b|연간|매년|년당|연당|(?:^|[\s,(])연(?=\s*\d)/i],
  ["cadence:quarterly", /\b(?:quarterly|per\s+quarter)\b|\/(?:qtr|quarter)\b|분기별|분기당|매분기/i],
  ["cadence:monthly", /\b(?:monthly|per\s+month|a\s+month|mom)\b|\/(?:mo|month)\b|월간|매월|월별|월당|(?:^|[\s,(])월(?=\s*\d)/i],
  ["cadence:weekly", /\b(?:weekly|per\s+week|a\s+week)\b|\/(?:wk|week)\b|주간|매주|주별|주당|(?:^|[\s,(])주(?=\s*\d)/i],
  ["cadence:daily", /\b(?:daily|per\s+day|a\s+day)\b|\/(?:day)\b|일간|매일|일별|일당/i],
  ["cadence:hourly", /\b(?:hourly|per\s+hour|an\s+hour)\b|\/(?:hr|hour)\b|시간당|시급/i],
];
function cadenceTokens(text: string): string[] {
  const n = normalize(text).replace(CADENCE_DOC_TITLE_RE, " ");
  const out: string[] = [];
  for (const [tag, re] of CADENCE_RULES) {
    if (re.test(n)) out.push(tag);
  }
  return Array.from(new Set(out)).sort();
}
const BOUND_RULES: Array<[string, RegExp]> = [
  ["bound:lt", /\b(?:below|under|less\s+than|fewer\s+than|lower\s+than|up\s+to|at\s+most|no\s+more\s+than|capped\s+at)\b|[<≤]|미만|이하|못\s*미치|최대|이내/i],
  ["bound:gt", /\b(?:above|over|more\s+than|greater\s+than|higher\s+than|exceed(?:s|ed|ing)?|at\s+least|no\s+less\s+than|minimum\s+of)\b|[>≥]|초과|이상|넘는|넘었|최소/i],
  ["bound:range", /\bbetween\b[^,;.?!]*?\band\b|\brang(?:e|ed|es|ing)\s+from\b|(?:\d|원|%|달러)\s*(?:에서|부터)\s*[^,;.?!]{1,25}?\s*(?:사이|까지)/i],
];
function boundQualifiersOf(text: string): string[] {
  const n = normalize(text);
  const out: string[] = [];
  for (const [tag, re] of BOUND_RULES) {
    if (re.test(n)) out.push(tag);
  }
  return Array.from(new Set(out)).sort();
}
const CORRECTION_RE = /\b(?:correct(?:s|ed|ing|ion)?|revis(?:e|es|ed|ing|ion)|restat(?:e|es|ed|ing|ement)|amend(?:s|ed|ing|ment)|errat(?:um|a)|supersede[ds]?|retract(?:s|ed|ing|ion)?|withdrew|withdrawn)\b|정정|수정\s*(?:공시|됐|되었|했다|함)|재작성|철회/i;
function hasTransitionSourceMismatch(claim: string, boundClause: string, claimPrimaryNumSet: Set<string>): boolean {
  const numTok = "(?:[$€£¥₩]\\s*\\d[\\d,]*(?:\\.\\d+)?(?:\\s*(?:thousand|million|billion|trillion|bn|tn|k|m)\\b)?|\\d[\\d,]*(?:\\.\\d+)?(?:\\s*(?:조|억|만|천)?\\s*(?:원|달러|유로|%|percent))?)";
  const enRe = new RegExp(`\\bfrom\\s+(${numTok})\\s+to\\s+(${numTok})`, "gi");
  const koRe = new RegExp(`(${numTok})\\s*(?:에서|부터)\\s*(${numTok})\\s*(?:으?로|까지)`, "gi");
  for (const re of [enRe, koRe]) {
    for (const m of boundClause.matchAll(re)) {
      const aFigs = figuresIn(m[1]).filter((f) => !YEAR_NUM.test(f.value));
      const bFigs = figuresIn(m[2]).filter((f) => !YEAR_NUM.test(f.value));
      if (aFigs.length === 1 && bFigs.length === 1 && aFigs[0].value !== bFigs[0].value) {
        if (claimPrimaryNumSet.has(aFigs[0].value) && !claimPrimaryNumSet.has(bFigs[0].value)) {
          return true;
        }
      }
    }
  }
  return false;
}
function hasJointEntityAttribution(claimEntities: string[], boundClause: string): boolean {
  if (claimEntities.length === 0) return false;
  const claimLower = new Set(claimEntities.map((e) => e.toLowerCase()));
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const e of claimEntities) {
    if (/[가-힣]/.test(e)) {
      const koRe = new RegExp(`${esc(e)}(?:과|와)\\s+([가-힣]{2,})`, "g");
      for (const m of boundClause.matchAll(koRe)) {
        const partner = m[1].replace(/(?:은|는|이|가|의)$/, "");
        if (partner && !KO_COMMON.has(partner) && !claimLower.has(partner.toLowerCase())) return true;
      }
    } else {
      const enRe = new RegExp(`\\b${esc(e)}(?:'s|’s)?\\s+(?:and|&)\\s+([A-Z][a-z]{2,})\\b`, "g");
      for (const m of boundClause.matchAll(enRe)) {
        const partner = m[1];
        if (!MONTH_WORDS.has(partner.toLowerCase()) && !START_SKIP.has(partner.toLowerCase()) && !claimLower.has(partner.toLowerCase())) {
          return true;
        }
      }
    }
  }
  return false;
}

export function verifyOffline(claim: string, source: string): VerifyResult {
  const { passage, overlap } = bestPassage(claim, source);
  const r = (v: VerifyResult["verdict"], q: string, e: string, f = "") => result(v, q, e, claim, source, f);

  const review = financialReview(claim, source);
  if (review) return r(review.verdict, review.quote, review.verdict === "contradicted"
    ? "The identical reported monetary quantity and context have conflicting profit/loss polarity."
    : "The reporting entity, accounting metric, period or polarity could not be matched unambiguously. Review the original source.");

  // 1. Direct quotes: the quoted words themselves must be in the source.
  const quotes = quotedText(claim);
  if (quotes.length > 0) {
    const missing = quotes.filter((q) => !quoteAppears(q, source));
    if (missing.length === 0) {
      const speaker = namedQuotedSpeaker(claim);
      const spans = splitSentences(source);
      const sen = spans.find((x) => quoteAppears(quotes[0], x) && (!speaker || directlyAttributedQuote(quotes[0], speaker, x))) ??
        spans.find((x) => quoteAppears(quotes[0], x)) ?? passage;
      if (speaker && !quotes.every((q) => directlyAttributedQuote(q, speaker, source))) {
        return r("not_found", sen, "The words occur in the source, but the rules cannot confirm that the named speaker said those words.");
      }
      const unnamed = missingNames(claim.replace(/["\u201C\u2018'][^"\u201D\u2019']*["\u201D\u2019']/g, ""), sen);
      if (unnamed.length) return r("not_found", sen, `The quoted words are in the source, but ${unnamed.join(", ")} is not in the same evidence, so check who said them.`);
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
      if (missingAttribution(claim, evidence)) {
        return r("not_found", evidence, "The number appears in the excerpt, but the matching passage does not establish this property or attribution.");
      }
      const scope = scopeGap(claim, evidence);
      const unnamed = missingNames(claim, source);
      if (scope.length || unnamed.length || overlapWith(claim, evidence) < 0.6) {
        if (!scope.length && !unnamed.length) {
          const figNums = figuresIn(claim).filter((f) => !YEAR_NUM.test(f.value) && f.unit !== "quarter" && f.unit !== "month" && f.unit !== "day").map((f) => f.value);
          const evClauses = splitClauses(evidence);
          const matchedEv = figNums.length > 0
            ? evClauses.find((c) => {
                const sn = new Set(numbersIn(c));
                return figNums.every((n) => sn.has(n));
              }) ?? evidence
            : evidence;
          const cm = metricClassesOf(claim);
          const em = metricClassesOf(matchedEv);
          const sameTags = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
          if ((cm.length > 0 || em.length > 0) && !sameTags(cm, em)) {
            return r("not_found", evidence, "The financial metric in the claim does not match the metric in the source clause.");
          }
          const cc = cadenceTokens(claim);
          const ec = cadenceTokens(matchedEv);
          if ((cc.length > 0 || ec.length > 0) && !sameTags(cc, ec)) {
            return r("not_found", evidence, "The reporting frequency or rate cadence in the claim does not match the source clause.");
          }
          const cb = boundQualifiersOf(claim);
          const eb = boundQualifiersOf(matchedEv);
          if ((cb.length > 0 || eb.length > 0) && !sameTags(cb, eb)) {
            return r("not_found", evidence, "The bound, inequality, or range qualifier in the claim does not match the source clause.");
          }
        }
        const why = scope.length
          ? `The figures match, but the source doesn't say "${scope.join('", "')}".`
          : unnamed.length
            ? `The figures match, but ${unnamed.join(", ")} isn't in the source.`
            : "The figures match, but the wording around them differs. Read it to confirm.";
        return r("not_found", evidence, why);
      }
      // Structural single-clause binding: subject, primary figures, period, metric class/scope,
      // modality, and polarity must agree within the SAME clause (no cross-sentence or
      // within-sentence borrowing), and no coexisting source clause may contradict the claim.
      const isPrimaryFig = (f: Figure) => !YEAR_NUM.test(f.value) && f.unit !== "quarter" && f.unit !== "month" && f.unit !== "day";
      const sameSet = (a: string[], b: string[]) => {
        if (a.length !== b.length) return false;
        const bs = new Set(b);
        return a.every((x) => bs.has(x));
      };
      const normSet = (xs: string[]) => Array.from(new Set(xs.map((x) => x.toLowerCase()))).sort();
      const yearsOf = (s: string) => Array.from(new Set(figuresIn(s).filter((f) => YEAR_NUM.test(f.value)).map((f) => f.value))).sort();
      const claimClauses = splitClauses(claim);
      const entities = entityNamesOf(claim);
      const claimPeriods = periodTokens(claim);
      const claimYears = yearsOf(claim);
      const claimMetrics = metricClassesOf(claim);
      const primaryFigs = figuresIn(claim).filter(isPrimaryFig);
      const primaryNums = primaryFigs.map((f) => f.value);
      const periodConflict = (a: string[], b: string[]) => {
        const prefix = (p: string) => p[0];
        return a.some((pa) => b.some((pb) => prefix(pa) === prefix(pb) && pa !== pb));
      };
      const hasAllEntities = (s: string) => {
        const ns = normalize(s);
        return entities.every((e) => ns.includes(e.toLowerCase()));
      };
      const hasAllPrimaryNums = (s: string) => {
        const sn = new Set(numbersIn(s));
        return primaryNums.every((n) => sn.has(n));
      };
      const hasAllPeriods = (s: string) => {
        if (claimPeriods.length === 0) return true;
        const sp = new Set(periodTokens(s));
        return claimPeriods.every((p) => sp.has(p));
      };
      if (claimClauses.length === 1 && primaryNums.length > 0) {
        const srcSens = splitSentences(source);
        type ClauseItem = { text: string; senIdx: number; clIdx: number; sen: string };
        const flatClauses: ClauseItem[] = [];
        srcSens.forEach((sen, senIdx) => {
          splitClauses(sen).forEach((text, clIdx) => {
            flatClauses.push({ text, senIdx, clIdx, sen });
          });
        });
        const directIdx = flatClauses.findIndex(
          (c) =>
            hasAllPrimaryNums(c.text) &&
            (entities.length === 0 || hasAllEntities(c.text)) &&
            hasAllPeriods(c.text),
        );
        const directMatch = directIdx >= 0 ? flatClauses[directIdx] : undefined;
        let boundClause = directMatch?.text ?? "";
        let boundQuote = directMatch?.sen ?? "";
        const boundIndices = new Set<number>();
        if (directIdx >= 0) boundIndices.add(directIdx);
        if (!boundClause && (entities.length > 0 || claimPeriods.length > 0)) {
          for (let i = 1; i < flatClauses.length; i += 1) {
            const cur = flatClauses[i];
            const prev = flatClauses[i - 1];
            if (!hasAllPrimaryNums(cur.text) || !hasAllPeriods(cur.text)) continue;
            if (entities.length > 0 && !hasAllEntities(prev.text)) continue;
            const curEntities = entityNamesOf(cur.text);
            const competing = entities.length > 0 && curEntities.some((e) => !entities.some((ce) => ce.toLowerCase() === e.toLowerCase()));
            if (competing) continue;
            const prevFigs = figuresIn(prev.text).filter(isPrimaryFig);
            const prevFigConflict = primaryFigs.some((pf) =>
              prevFigs.some((xf) => xf.unit === pf.unit && xf.value !== pf.value),
            );
            if (prevFigConflict) continue;
            if (claimPeriods.length > 0 && periodConflict(claimPeriods, periodTokens(prev.text))) continue;
            boundClause = `${prev.text} ${cur.text}`;
            boundQuote = prev.senIdx === cur.senIdx ? cur.sen : `${prev.sen} ${cur.sen}`;
            boundIndices.add(i - 1);
            boundIndices.add(i);
            break;
          }
        }
        if (!boundClause) {
          const entSen = entities.length > 0 ? srcSens.find((s) => hasAllEntities(s)) : undefined;
          return r("not_found", entSen ?? evidence, "The figures, period, and subject do not appear together in the same source clause.");
        }
        if (hasNegation(claim) !== hasNegation(boundClause)) {
          return r("contradicted", boundQuote, "The matching sentence in the source says the opposite (it has a \"not\" that the claim doesn't, or the other way round).");
        }
        if (HEDGED_MODALITY_RE.test(stripMonthMay(claim)) !== HEDGED_MODALITY_RE.test(stripMonthMay(boundClause))) {
          return r("not_found", boundQuote, "The claim and source differ in certainty or forecast/hedged wording. Review the original source.");
        }
        const bPeriods = new Set(periodTokens(boundClause));
        if (claimPeriods.some((p) => !bPeriods.has(p))) {
          return r("not_found", boundQuote, "The reporting period in the claim does not match the source passage.");
        }
        const boundMetrics = metricClassesOf(boundClause);
        if ((claimMetrics.length > 0 || boundMetrics.length > 0) && !sameSet(claimMetrics, boundMetrics)) {
          return r("not_found", boundQuote, "The financial metric in the claim does not match the metric in the source clause.");
        }
        const claimCadences = cadenceTokens(claim);
        const boundCadences = cadenceTokens(boundClause);
        if ((claimCadences.length > 0 || boundCadences.length > 0) && !sameSet(claimCadences, boundCadences)) {
          return r("not_found", boundQuote, "The reporting frequency or rate cadence in the claim does not match the source clause.");
        }
        const claimBounds = boundQualifiersOf(claim);
        const boundBounds = boundQualifiersOf(boundClause);
        if ((claimBounds.length > 0 || boundBounds.length > 0) && !sameSet(claimBounds, boundBounds)) {
          return r("not_found", boundQuote, "The bound, inequality, or range qualifier in the claim does not match the source clause.");
        }
        if (CORRECTION_RE.test(claim) !== CORRECTION_RE.test(boundClause)) {
          return r("not_found", boundQuote, "The source passage describes a correction, revision, or restatement not reflected in the claim. Review the original source.");
        }
        if (hasTransitionSourceMismatch(claim, boundClause, new Set(primaryNums))) {
          return r("not_found", boundQuote, "The claim cites a starting value from a transition or range in the source without its ending value. Review the original source.");
        }
        if (hasJointEntityAttribution(entities, boundClause)) {
          return r("not_found", boundQuote, "The source attributes this figure to multiple or combined entities, not solely to the subject in the claim.");
        }
        // Coexisting conflicting evidence scan across all other clauses in the source.
        const plPolarity = (ms: string[]) => {
          const hasP = ms.includes("profit");
          const hasL = ms.includes("loss");
          return hasP && !hasL ? "profit" : hasL && !hasP ? "loss" : "";
        };
        const plBaseMetrics = (ms: string[]) =>
          Array.from(new Set(ms.map((t) => (t === "profit" || t === "loss" ? "pl" : t)))).sort();
        const claimEntNorm = normSet(entities);
        const claimPeriodsSorted = [...claimPeriods].sort();
        const claimNeg = hasNegation(claim);
        const claimHedged = HEDGED_MODALITY_RE.test(stripMonthMay(claim));
        const claimPl = plPolarity(claimMetrics);
        const claimPlBase = plBaseMetrics(claimMetrics);
        for (let idx = 0; idx < flatClauses.length; idx += 1) {
          if (boundIndices.has(idx)) continue;
          const other = flatClauses[idx];
          const otherYears = yearsOf(other.text);
          if (!sameSet(claimYears, otherYears)) continue;
          const otherPeriodsSorted = periodTokens(other.text).sort();
          if (!sameSet(claimPeriodsSorted, otherPeriodsSorted)) continue;
          const otherEntNorm = normSet(entityNamesOf(other.text));
          const sameEntOrCorrection = sameSet(claimEntNorm, otherEntNorm) || (otherEntNorm.length === 0 && CORRECTION_RE.test(other.text));
          if (!sameEntOrCorrection) continue;
          const otherMetrics = metricClassesOf(other.text);
          const otherPl = plPolarity(otherMetrics);
          if (claimPl && otherPl && claimPl !== otherPl && sameSet(claimPlBase, plBaseMetrics(otherMetrics))) {
            return r("not_found", other.sen, "The source contains conflicting figures or statements for the same subject, period, and metric. Review the original source.");
          }
          if (claimMetrics.length > 0 || otherMetrics.length > 0) {
            if (!sameSet(claimMetrics, otherMetrics)) continue;
          } else if (overlapWith(claim, other.text) < 0.5) {
            continue;
          }
          const otherPrimaryFigs = figuresIn(other.text).filter(isPrimaryFig);
          if (!hasAllPrimaryNums(other.text)) {
            const hasUnitDiff = primaryFigs.some((cf) =>
              otherPrimaryFigs.some((of) => cf.unit === of.unit && cf.value !== of.value),
            );
            if (hasUnitDiff) {
              return r("not_found", other.sen, "The source contains conflicting figures or statements for the same subject, period, and metric. Review the original source.");
            }
          } else if (
            claimNeg !== hasNegation(other.text) ||
            claimHedged !== HEDGED_MODALITY_RE.test(stripMonthMay(other.text))
          ) {
            return r("not_found", other.sen, "The source contains conflicting figures or statements for the same subject, period, and metric. Review the original source.");
          }
        }
      } else {
        if (HEDGED_MODALITY_RE.test(stripMonthMay(claim)) !== HEDGED_MODALITY_RE.test(stripMonthMay(evidence))) {
          return r("not_found", evidence, "The claim and source differ in certainty or forecast/hedged wording. Review the original source.");
        }
        const ePeriods = new Set(periodTokens(evidence));
        if (claimPeriods.some((p) => !ePeriods.has(p))) {
          return r("not_found", evidence, "The reporting period in the claim does not match the source passage.");
        }
        const claimCadences = cadenceTokens(claim);
        const evCadences = cadenceTokens(evidence);
        if ((claimCadences.length > 0 || evCadences.length > 0) && !sameSet(claimCadences, evCadences)) {
          return r("not_found", evidence, "The reporting frequency or rate cadence in the claim does not match the source clause.");
        }
        const claimBounds = boundQualifiersOf(claim);
        const evBounds = boundQualifiersOf(evidence);
        if ((claimBounds.length > 0 || evBounds.length > 0) && !sameSet(claimBounds, evBounds)) {
          return r("not_found", evidence, "The bound, inequality, or range qualifier in the claim does not match the source clause.");
        }
        if (CORRECTION_RE.test(claim) !== CORRECTION_RE.test(evidence)) {
          return r("not_found", evidence, "The source passage describes a correction, revision, or restatement not reflected in the claim. Review the original source.");
        }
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
