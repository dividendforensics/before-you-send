import { test } from "node:test";
import assert from "node:assert/strict";
import { figuresIn, verifyOffline } from "../lib/claims.ts";

test("signed cash flow, percentage, and currency-code figures retain explicit polarity", () => {
  for (const source of ["Operating cash flow was -$5 million in 2025.", "Operating cash flow was $-5 million in 2025.", "Operating cash flow was −$5 million in 2025.", "Operating cash flow was USD -5 million in 2025."]) {
    assert.ok(figuresIn(source).some(f => f.value === "-5000000" && f.unit === "$"), source);
    assert.equal(verifyOffline("Operating cash flow was $5 million in 2025.", source).verdict, "contradicted", source);
  }
  assert.equal(verifyOffline("The margin was 7% in 2025.", "The margin was -7% in 2025.").verdict, "contradicted");
  assert.equal(verifyOffline("Operating cash flow was -$5 million in 2025.", "Operating cash flow was $5 million in 2025.").verdict, "contradicted");
  assert.equal(verifyOffline("Operating cash flow was -$5 million in 2025.", "Operating cash flow was -$5 million in 2025.").verdict, "supported");
  assert.equal(verifyOffline("Operating cash flow was $5 million in 2025.", "Operating cash flow was +$5 million in 2025.").verdict, "supported");
  for (const range of ["From 2025-2026", "From 2025 - 2026", "From 2025 – 2026", "From 2025 -2026"]) assert.deepEqual(figuresIn(range), [{value:"2025",unit:""}, {value:"2026",unit:""}]);
  assert.deepEqual(figuresIn("£150-160 million"), [{value:"150000000",unit:"£"}, {value:"160000000",unit:"£"}]);
});

test("sign-changing verification does not manufacture a misleading automatic fix", () => {
  const negToPos = verifyOffline("Operating cash flow was -$5 million in 2025.", "Operating cash flow was $5 million in 2025.");
  const percent = verifyOffline("The margin was -7% in 2025.", "The margin was 7% in 2025.");
  assert.equal(negToPos.verdict, "contradicted");
  assert.equal(negToPos.fix, "");
  assert.equal(percent.verdict, "contradicted");
  assert.equal(percent.fix, "");
});
