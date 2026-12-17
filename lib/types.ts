// Shared types for Before You Send.

export type ClaimKind =
  | "number" // figures, percentages, money, counts
  | "date" // years, dates, durations tied to events
  | "quote" // words attributed to someone
  | "citation" // "a study found", "according to", a named paper or law
  | "name" // who did what, titles, places
  | "causal" // X caused Y, X leads to Y
  | "general"; // anything else checkable

export type Risk = "high" | "medium" | "low";

export type Verdict = "unchecked" | "supported" | "contradicted" | "not_found";

/** Who published the source the user pasted (SIFT: "Investigate the source"). */
export type SourceType = "" | "original" | "secondhand" | "unsure";

/** The independent checks behind one verdict. null = that check did not run. */
export interface Checks {
  quoteLock: boolean | null; // the evidence quote is in the source word for word
  figures: boolean | null; // every figure in the claim is in the source (checked by code, not the model)
  grounding: number | null; // Amazon Bedrock Guardrails contextual grounding score, 0 to 1
  groundingThreshold: number | null; // score needed for "supported" (GROUNDING_THRESHOLD)
  groundingFailed: boolean; // the grounding check is set up but the call failed, so this verdict is missing a judge
  judgesAgree: boolean | null; // the AI judge and the rule-based judge reached the same verdict
  arithmetic?: { expression: string; value: number | null }[]; // the AI's working, recomputed by code from source numbers (null = rejected)
}

export interface Claim {
  id: string;
  text: string; // the claim, as written in the answer
  context: string; // what the claim refers to when the sentence doesn't say (e.g. "Lumen Coffee Co.")
  question: string; // what to look for in the source
  kind: ClaimKind;
  risk: Risk;
  why: string; // one line: why this needs checking
  searchHint: string; // what to search for to find the original
  verdict: Verdict;
  sourceUrl: string;
  sourceType: SourceType;
  sourceExcerpt: string;
  evidenceQuote: string; // exact words from the source, verified to exist in it
  counterQuote: string; // words in the source that point the other way, if any
  fix: string; // suggested correction for a contradicted claim
  useFix: boolean; // the user accepted the correction
  userGuess: Verdict; // the user's own call before seeing the verdict ("unchecked" if not asked)
  checks: Checks | null;
  checkedBy: "" | "ai" | "rules" | "you"; // who reached the verdict
  fixCheck: "" | "ai" | "figures"; // how the suggested fix was checked
  checkedAt: string;
  note: string;
}

export interface VerifyResult {
  verdict: "supported" | "contradicted" | "not_found";
  quote: string; // exact span from the source ("" when nothing matched)
  quoteFound: boolean; // the quote was found word for word in the source
  counterQuote: string; // exact span pointing the other way ("" if none)
  fix: string; // corrected wording when contradicted ("" otherwise)
  explanation: string;
  checks: Checks;
  mode: "ai" | "offline";
  /** How the suggested fix was checked: "ai" = re-judged by the AI as a new claim against the source; "figures" = only its figures and the rules were checked. */
  fixCheck?: "" | "ai" | "figures";
  /** Set when a usage limit was reached, so the built-in rules answered instead of Bedrock. */
  limited?: "" | "per_ip" | "total";
  /** Set when the AI was called but failed, so the built-in rules answered instead. */
  aiFailed?: boolean;
  /** Bedrock calls this request made, for measuring cost: first verdict, fix re-checks, grounding check. */
  calls?: BedrockCalls;
}

export interface BedrockCalls {
  judge: number;
  fixRecheck: number;
  guardrail: number;
  audit?: number; // second, adversarial read of a "supported" verdict
}

/** Bedrock grounding check state for one verdict. */
export function guardrailState(c: Pick<Checks, "grounding" | "groundingFailed"> | null): "off" | "ok" | "failed" {
  if (!c) return "off";
  if (c.groundingFailed) return "failed";
  return c.grounding === null ? "off" : "ok";
}

export interface SplitResult {
  claims: Claim[];
  uncheckable: string[]; // opinions, advice and predictions: shown, never given a verdict
  mode: "ai" | "offline";
  limited?: "" | "per_ip" | "total";
  calls?: { split: number };
}

export const LIMITS = {
  answerChars: 12000,
  excerptChars: 6000, // also bounds the grounding check: at most ~8 text units per call
  maxClaims: 25,
} as const;
