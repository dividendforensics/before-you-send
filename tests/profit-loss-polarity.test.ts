import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyOffline } from "../lib/claims.ts";

const profit = "The company reported a profit of $5 million in 2025.";
const loss = "The company reported a loss of $5 million in 2025.";

test("same subject, period and positive monetary quantity cannot be both reported profit and loss", () => {
  for (const [claim, source] of [[profit, loss], [loss, profit], ["The company reported a net profit of USD 5 million in 2025.", "The company reported a net loss of $5,000,000 in 2025."]]) {
    const r = verifyOffline(claim, source);
    assert.equal(r.verdict, "contradicted", `${claim} vs ${source}`);
    assert.equal(r.fix, "", "semantic polarity must not be auto-rewritten");
  }
  assert.equal(verifyOffline(profit, profit).verdict, "supported");
  assert.equal(verifyOffline(loss, loss).verdict, "supported");
});

test("guarded polarity check does not infer a contradiction across different subjects, modifiers, periods or negated claims", () => {
  const fixtures = [
    [profit, "Another company reported a loss of $5 million in 2025."],
    [profit, "The company reported an operating loss of $5 million in 2025."],
    [profit, "The company reported a loss of $5 million in 2024."],
    ["The company did not report a profit of $5 million in 2025.", "The company did not report a loss of $5 million in 2025."],
    ["The company expects a profit of $5 million in 2025.", "The company expects a loss of $5 million in 2025."],
    ["The company reported profit and loss figures of $5 million in 2025.", "The company reported a loss of $5 million in 2025."],
  ];
  for (const [claim, source] of fixtures) {
    const r = verifyOffline(claim, source);
    assert.doesNotMatch(r.explanation, /conflicting profit\/loss polarity/, claim);
  }
});
