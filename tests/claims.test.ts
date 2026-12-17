import { test } from "node:test";
import assert from "node:assert/strict";
import { coverage, figuresIn, quoteAppears, splitOffline, verifyOffline, sortByRisk, tally } from "../lib/claims.ts";
import { correctedAnswer } from "../lib/highlight.ts";
import { allowAi, clientIp } from "../lib/rate-limit.ts";
import { EXAMPLE_ANSWER, EXAMPLE_SOURCE } from "../lib/example.ts";

test("quote lock: exact quote is found, invented quote is not", () => {
  assert.equal(quoteAppears("revenue grew 14% in 2025", "In its report, revenue grew 14%  in 2025."), true);
  assert.equal(quoteAppears("revenue grew 18% in 2025", "In its report, revenue grew 14% in 2025."), false);
  assert.equal(quoteAppears("14%", "revenue grew 14%"), false, "too short to count as evidence");
});

test("example answer splits into checkable claims, highest risk first", () => {
  const claims = splitOffline(EXAMPLE_ANSWER);
  assert.ok(claims.length >= 4, `got ${claims.length}`);
  const sorted = sortByRisk(claims);
  assert.equal(sorted[0].risk, "high");
});

test("example: the 18% growth claim is contradicted by the 14% source", () => {
  const claim = splitOffline(EXAMPLE_ANSWER).find((c) => c.text.includes("18%"));
  assert.ok(claim, "18% claim present");
  const r = verifyOffline(claim!.text, EXAMPLE_SOURCE);
  assert.equal(r.verdict, "contradicted");
  assert.ok(r.quote && EXAMPLE_SOURCE.includes(r.quote.slice(0, 20)));
});

test("example: the store count claim is supported", () => {
  const claim = splitOffline(EXAMPLE_ANSWER).find((c) => /58/.test(c.text));
  assert.ok(claim, "58 stores claim present");
  assert.equal(verifyOffline(claim!.text, EXAMPLE_SOURCE).verdict, "supported");
});

test("unrelated source gives not_found, never supported", () => {
  const r = verifyOffline("Revenue grew 18% in 2025.", "The weather in Busan was mild this spring.");
  assert.equal(r.verdict, "not_found");
});

test("tally counts verdicts", () => {
  const claims = splitOffline(EXAMPLE_ANSWER);
  const t = tally(claims);
  assert.equal(t.unchecked, claims.length);
});

test("same number, different unit is a contradiction", () => {
  const r = verifyOffline("The river is about 340 miles long.", "The river flows roughly 340 kilometres before emptying into the lake.");
  assert.equal(r.verdict, "contradicted");
});

test("a negation flip is a contradiction", () => {
  const r = verifyOffline("The Lumen 8 tablet ships with a charger in the box.", "The Lumen 8 does not include a charger in the box.");
  assert.equal(r.verdict, "contradicted");
});

test("a number in a product name is not a figure", () => {
  const r = verifyOffline("The Lumen 8 tablet supports a stylus.", "The Lumen 8 tablet has an 11-inch display and weighs 480 grams.");
  assert.notEqual(r.verdict, "supported");
});

test("1.2 million and 1,200,000 are the same figure", () => {
  const r = verifyOffline("The ferry carried 1,200,000 passengers last year.", "The ferry carried roughly 1.2 million passengers last year.");
  assert.notEqual(r.verdict, "contradicted");
});

test("word overlap alone never gives supported", () => {
  const r = verifyOffline("Under the treaty, Ostrel ceded the town to Valmere.", "Under the treaty, Valmere ceded the town to Ostrel.");
  assert.notEqual(r.verdict, "supported");
});

test("a wrong figure gets a correction built from the source", () => {
  const r = verifyOffline("Revenue grew 18% to $42.6 million in 2025.", "Revenue grew 14% to $42.6 million in 2025.");
  assert.equal(r.verdict, "contradicted");
  assert.equal(r.fix, "Revenue grew 14% to $42.6 million in 2025.");
});

test("trillion and currency codes are read as figures with scale and sign", () => {
  assert.deepEqual(figuresIn("KRW 1.62 trillion"), [{ value: "1620000000000", unit: "₩" }]);
  assert.deepEqual(figuresIn("USD 40 million"), [{ value: "40000000", unit: "$" }]);
  assert.equal(verifyOffline("Sales reached KRW 1.62 trillion.", "Sales reached ₩1,620,000,000,000 this year.").verdict === "contradicted", false);
});

test("corrections are placed despite spacing and case, and misses are reported", () => {
  const r = correctedAnswer("Intro.  revenue   grew 18% last year. End.", [
    { text: "Revenue grew 18% last year.", fix: "Revenue grew 14% last year." },
    { text: "A sentence that is not there.", fix: "Something else." },
  ]);
  assert.equal(r.text, "Intro.  Revenue grew 14% last year. End.");
  assert.equal(r.applied, 1);
  assert.deepEqual(r.missed, ["A sentence that is not there."]);
});

test("the caller can't choose their own address for the rate limit", () => {
  const req = new Request("http://x", { headers: { "x-forwarded-for": "1.2.3.4, 203.0.113.9" } });
  assert.equal(clientIp(req), "203.0.113.9");
});

test("coverage: sentences that never became a claim are listed, not silently dropped", () => {
  const answer = "Revenue grew 14% to $42.6 million in 2025. The board met in Lisbon to approve the new plan. Want more detail?";
  const cov = coverage(answer, [{ text: "Revenue grew 14% to $42.6 million in 2025." }], []);
  assert.equal(cov.sentences, 2, "the question is not counted");
  assert.deepEqual(cov.missed, ["The board met in Lisbon to approve the new plan."]);
  const all = coverage(answer, [{ text: "Revenue grew 14% to $42.6 million in 2025." }, { text: "The board met in Lisbon" }], []);
  assert.equal(all.missed.length, 0);
});

test("usage limits: over the per-connection limit the AI is skipped instead of refusing", () => {
  process.env.RATE_LIMIT_PER_IP = "2";
  try {
    assert.equal(allowAi("203.0.113.9"), "ok");
    assert.equal(allowAi("203.0.113.9"), "ok");
    assert.equal(allowAi("203.0.113.9"), "per_ip");
    assert.equal(allowAi("198.51.100.4"), "ok", "another connection is not affected");
  } finally {
    delete process.env.RATE_LIMIT_PER_IP;
  }
});
