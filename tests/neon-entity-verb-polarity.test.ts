import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyOffline } from "../lib/claims.ts";

test("verb-form profit/loss polarity reversal (earned vs lost, KO 벌었다/잃었다/손해) is contradicted without auto-fix", () => {
  for (const [claim, source] of [
    ["Acme earned $10M in Q1 2026.", "Acme lost $10M in Q1 2026."],
    ["Acme lost $10M in Q1 2026.", "Acme earned $10M in Q1 2026."],
    ["Alpha Corp earned $5 million in 2025.", "Alpha Corp lost $5 million in 2025."],
    ["Alpha earned 20 million USD in Q1 2026.", "Alpha lost 20 million USD in Q1 2026."],
    ["Alpha earned €9 million in revenue in 2026.", "Alpha lost €9 million in revenue in 2026."],
    ["가온은 2026년 10억원을 벌었다.", "가온은 2026년 10억원을 잃었다."],
    ["별은 2026년 8억원의 이익을 냈다.", "별은 2026년 8억원의 손해를 냈다."],
  ]) {
    const r = verifyOffline(claim, source);
    assert.equal(r.verdict, "contradicted", `${claim} vs ${source} got ${r.verdict}`);
    assert.equal(r.fix, "");
  }
  assert.equal(verifyOffline("Acme earned $10M in Q1 2026.", "Acme earned $10M in Q1 2026.").verdict, "supported");
  assert.equal(verifyOffline("Alpha earned 20 million USD in Q1 2026.", "Alpha earned 20 million USD in Q1 2026.").verdict, "supported");
  assert.equal(verifyOffline("가온은 2026년 10억원을 벌었다.", "가온은 2026년 10억원을 벌었다.").verdict, "supported");
});

test("month May is distinguished from modal may in financial claims", () => {
  assert.equal(
    verifyOffline("Orion recorded net income of USD 400 in May 2026.", "Orion recorded net income of USD 400 in May 2026.").verdict,
    "supported",
  );
  assert.equal(
    verifyOffline("Orion recorded net income of USD 400 in May 2026.", "Orion recorded net loss of USD 400 in May 2026.").verdict,
    "contradicted",
  );
  assert.notEqual(
    verifyOffline("Orion may earn USD 400 in 2026.", "Orion earned USD 400 in 2026.").verdict,
    "supported",
  );
});

test("bare scaled profit/loss claims without currency signs are contradicted", () => {
  for (const [claim, source] of [
    ["Acme's 2026 profit was 15 million.", "Acme's 2026 loss was 15 million."],
    ["Acme reported net income of 25 million in 2026.", "Acme reported net loss of 25 million in 2026."],
  ]) {
    const r = verifyOffline(claim, source);
    assert.equal(r.verdict, "contradicted", `${claim} vs ${source} got ${r.verdict}`);
    assert.equal(r.fix, "");
  }
  assert.equal(verifyOffline("Acme's 2026 profit was 15 million.", "Acme's 2026 profit was 15 million.").verdict, "supported");
});

test("leading English and Korean subject/entity swaps (incl. possessive 의) are never blindly supported", () => {
  for (const [claim, source] of [
    ["Alpha Corp earned $10M in Q1 2026.", "Beta Corp earned $10M in Q1 2026."],
    ["Alpha Corp reported revenue of $10M in Q1 2026.", "Beta Corp reported revenue of $10M in Q1 2026."],
    ["가온은 2025년 매출 100억원을 기록했다.", "나래는 2025년 매출 100억원을 기록했다."],
    ["가온은 2025년 순이익 50억원을 기록했다.", "나래는 2025년 순이익 50억원을 기록했다."],
    ["가온의 매출은 2026년 12억원이다.", "나래의 매출은 2026년 12억원이다."],
  ]) {
    const r = verifyOffline(claim, source);
    assert.notEqual(r.verdict, "supported", `${claim} vs ${source} got ${r.verdict}`);
  }
  assert.equal(verifyOffline("가온은 2025년 매출 100억원을 기록했다.", "가온은 2025년 매출 100억원을 기록했다.").verdict, "supported");
  assert.equal(verifyOffline("가온의 매출은 2026년 12억원이다.", "가온의 매출은 2026년 12억원이다.").verdict, "supported");
});

test("single-clause binding rejects cross-sentence and within-sentence borrowing", () => {
  for (const [claim, source] of [
    ["In Q2 2026, Acme reported revenue of $50M.", "In Q2 2026, Acme reported revenue of $25M. In Q2 2026, Beta reported revenue of $50M."],
    ["Alpha reported revenue of $40M in Q1.", "Alpha reported revenue of $30M in Q1. Beta reported revenue of $40M in Q1."],
    ["2026년 2분기 가온의 매출은 100억원이었다.", "2026년 2분기 가온의 매출은 70억원이었다. 2026년 2분기 나래의 매출은 100억원이었다."],
    ["In 2026, Nova reported revenue of $60 million.", "In 2026, Nova reported revenue of $45 million, while Vega reported revenue of $60 million."],
    ["별의 2026년 매출은 20억원이다.", "별의 2026년 매출은 15억원이고 달의 2026년 매출은 20억원이다."],
    ["별은 2026년 1분기 매출 20억원을 기록했다.", "별은 2026년 1분기 매출 14억원을, 2분기 매출 20억원을 기록했다."],
  ]) {
    const r = verifyOffline(claim, source);
    assert.notEqual(r.verdict, "supported", `${claim} vs ${source} got ${r.verdict}`);
  }
});

test("Korean negation, shortfall verbs, prospective modality, scale, and period mismatches are caught", () => {
  for (const [claim, source] of [
    ["가온은 2026년 매출 12억원을 달성했다.", "가온은 2026년 매출 12억원을 달성하지 못했다."],
    ["다온은 2026년 매출 20억원을 확보했다.", "다온은 2026년 매출 20억원을 확보하지 않았다."],
    ["Acme reported $9 million in revenue in Q2.", "Acme forecast $9 million in revenue in Q2."],
    ["Nova reported sales of $30 million in 2026.", "Nova anticipates sales of $30 million in 2026."],
    ["Nova reported sales of $30 million in 2026.", "Nova fell short of sales of $30 million in 2026."],
    ["가온은 2026년 매출 12억원을 기록했다.", "가온은 2026년 매출 12억원을 예상했다."],
    ["별은 2026년 매출 30억원을 달성했다.", "별은 2026년 매출 30억원 달성에 실패했다."],
    ["가온은 매출 10억원을 기록했다.", "가온은 매출 10만원을 기록했다."],
    ["가온은 2026년 상반기 매출 10억원을 기록했다.", "가온은 2026년 하반기 매출 10억원을 기록했다."],
    ["가온은 2026년 1분기 매출 12억원을 기록했다.", "가온은 2026년 2분기 매출 12억원을 기록했다."],
    ["Nova reported sales of $22 million in Sep 2026.", "Nova reported sales of $22 million in Nov 2026."],
  ]) {
    const r = verifyOffline(claim, source);
    assert.notEqual(r.verdict, "supported", `${claim} vs ${source} got ${r.verdict}`);
  }
  assert.equal(verifyOffline("가온은 매출 10억원을 기록했다.", "가온은 매출 10만원을 기록했다.").verdict, "contradicted");
  assert.equal(verifyOffline("가온은 2026년 상반기 매출 10억원을 기록했다.", "가온은 2026년 상반기 매출 10억원을 기록했다.").verdict, "supported");
});

test("r4 structural guards: bare conjunction dual-figure splitting, metric-class parity, and coexisting conflicting evidence", () => {
  // Bare conjunction dual-figure splitting (EN and KO)
  for (const [claim, source] of [
    ["Orion reported sales of $18M in March 2026.", "Orion reported sales of $15M in March 2026 and $18M in April 2026."],
    ["Orion reported revenue of $8M in Q1.", "Orion reported revenue of $7M in Q1 and Polaris reported revenue of $8M in Q1."],
    ["별은 2026년 1분기 매출 12억원을 기록했다.", "별은 2026년 1분기 매출 9억원을 기록했고 그리고 달은 2026년 1분기 매출 12억원을 기록했다."],
    ["별은 2026년 1분기 매출 12억원을 기록했다.", "별은 2026년 1분기 매출 9억원을 기록했다 또한 달은 2026년 1분기 매출 12억원을 기록했다."],
  ]) {
    const r = verifyOffline(claim, source);
    assert.notEqual(r.verdict, "supported", `${claim} vs ${source} got ${r.verdict}`);
  }
  // between X and Y range must stay merged (not split)
  assert.equal(
    verifyOffline("Orion expects revenue between $10M and $12M in 2026.", "Orion expects revenue between $10M and $12M in 2026.").verdict,
    "supported",
  );
  // Metric-class & scope-qualifier separation
  for (const [claim, source] of [
    ["Orion reported $30M in revenue for 2026.", "Orion reported $30M in expenses for 2026."],
    ["Orion reported $30M in operating profit for 2026.", "Orion reported $30M in gross profit for 2026."],
    ["Orion reported $30M in cash flow for 2026.", "Orion reported $30M in debt for 2026."],
    ["별은 2026년 매출 40억원을 기록했다.", "별은 2026년 비용 40억원을 기록했다."],
    ["별은 2026년 영업이익 10억원을 기록했다.", "별은 2026년 순이익 10억원을 기록했다."],
  ]) {
    const r = verifyOffline(claim, source);
    assert.notEqual(r.verdict, "supported", `${claim} vs ${source} got ${r.verdict}`);
  }
  // Coexisting conflicting evidence across the source (EN and KO)
  for (const [claim, source] of [
    ["Orion reported revenue of $80M in 2026.", "Orion reported revenue of $80M in 2026. Orion reported revenue of $65M in 2026."],
    ["별의 2026년 매출은 42억원이다.", "별의 2026년 매출은 42억원이다. 별의 2026년 매출은 38억원이다."],
    ["Orion reported revenue of $80M in 2026.", "Orion reported revenue of $80M in 2026. Orion did not report revenue of $80M in 2026."],
    ["Orion reported revenue of $80M in 2026.", "Orion reported revenue of $80M in 2026. Orion may report revenue of $80M in 2026."],
  ]) {
    const r = verifyOffline(claim, source);
    assert.notEqual(r.verdict, "supported", `${claim} vs ${source} got ${r.verdict}`);
  }
  // Compatible multi-sentence source with different period or different metric must remain supported
  assert.equal(
    verifyOffline("Orion reported revenue of $80M in Q1 2026.", "Orion reported revenue of $80M in Q1 2026. Orion reported revenue of $95M in Q2 2026.").verdict,
    "supported",
  );
  assert.equal(
    verifyOffline("Orion reported revenue of $80M in 2026.", "Orion reported revenue of $80M in 2026. Orion reported expenses of $65M in 2026.").verdict,
    "supported",
  );
  assert.equal(
    verifyOffline("Orion reported revenue of $80M in 2026.", "Orion reported revenue of $80M in 2026. Vega reported revenue of $65M in 2026.").verdict,
    "supported",
  );
});

test("r5 structural guards: KO directions, pctpt/bps, cadence, bounds, transitions, corrections, joint attribution, and coexisting P/L conflicts", () => {
  // Korean direction reversals
  for (const [claim, source] of [
    ["한빛의 2026년 매출은 15% 증가했다.", "한빛의 2026년 매출은 15% 감소했다."],
    ["한빛의 2026년 영업이익은 9% 상승했다.", "한빛의 2026년 영업이익은 9% 하락했다."],
  ]) {
    const r = verifyOffline(claim, source);
    assert.equal(r.verdict, "contradicted", `${claim} vs ${source} got ${r.verdict}`);
  }
  // Percentage point & basis point unit clashes
  for (const [claim, source] of [
    ["Comet increased its margin by 5% in 2026.", "Comet increased its margin by 5 percentage points in 2026."],
    ["Comet raised its yield by 2% in 2026.", "Comet raised its yield by 2 bps in 2026."],
    ["한빛의 마진은 2026년에 4% 올랐다.", "한빛의 마진은 2026년에 4%p 올랐다."],
  ]) {
    const r = verifyOffline(claim, source);
    assert.equal(r.verdict, "contradicted", `${claim} vs ${source} got ${r.verdict}`);
  }
  assert.equal(
    verifyOffline("Comet increased its margin by 5 percentage points in 2026.", "Comet increased its margin by 5 percentage points in 2026.").verdict,
    "supported",
  );
  // Cadence & frequency parity
  for (const [claim, source] of [
    ["Comet reported annual sales of $40M in 2026.", "Comet reported monthly sales of $40M in 2026."],
    ["Comet reported sales of $300 per month.", "Comet reported sales of $300 per year."],
    ["한빛의 2026년 연간 매출은 25억원이다.", "한빛의 2026년 월간 매출은 25억원이다."],
    ["한빛은 월 12만원을 지급했다.", "한빛은 연 12만원을 지급했다."],
  ]) {
    assert.notEqual(verifyOffline(claim, source).verdict, "supported", `${claim} vs ${source}`);
  }
  // Independent positive control: document title "annual report" must NOT trigger cadence mismatch
  assert.equal(
    verifyOffline(
      "Comet reported sales of $40M in 2026.",
      "According to the annual report, Comet reported sales of $40M in 2026.",
    ).verdict,
    "supported",
  );
  // Bound, inequality & range qualifiers
  for (const [claim, source] of [
    ["Comet reported revenue of $120M for 2026.", "Comet reported revenue below $120M for 2026."],
    ["Comet reported revenue of $120M for 2026.", "Comet reported revenue above $120M for 2026."],
    ["Comet reported a 14% growth rate in 2026.", "Comet reported a growth rate between 10% and 14% in 2026."],
    ["한빛의 2026년 매출은 50억원이다.", "한빛의 2026년 매출은 50억원 미만이다."],
    ["한빛의 2026년 매출은 50억원이다.", "한빛의 2026년 매출은 50억원 초과이다."],
    ["한빛은 2026년 매출 50억원을 기록했다.", "한빛은 2026년 매출 40억원에서 50억원 사이를 기록했다."],
  ]) {
    assert.notEqual(verifyOffline(claim, source).verdict, "supported", `${claim} vs ${source}`);
  }
  assert.equal(
    verifyOffline("Comet reported revenue below $120M for 2026.", "Comet reported revenue below $120M for 2026.").verdict,
    "supported",
  );
  // From/To transitions: starting value rejected, destination value allowed
  for (const [claim, source] of [
    ["Comet raised prices to $55 in 2026.", "Comet raised prices from $55 to $70 in 2026."],
    ["한빛은 2026년 가격을 30만원으로 인상했다.", "한빛은 2026년 가격을 30만원에서 45만원으로 인상했다."],
  ]) {
    assert.notEqual(verifyOffline(claim, source).verdict, "supported", `${claim} vs ${source}`);
  }
  assert.equal(
    verifyOffline("Comet raised prices to $70 in 2026.", "Comet raised prices from $55 to $70 in 2026.").verdict,
    "supported",
  );
  // Corrections / restatements & coexisting P/L conflicts
  for (const [claim, source] of [
    ["Comet reported revenue of $90M in 2026.", "Comet reported revenue of $90M in 2026 before correcting it to $40M."],
    ["Comet posted operating profit of $60M in 2026.", "Comet posted operating profit of $60M in 2026. Correction: Comet posted an operating loss of $60M in 2026."],
    ["한빛의 2026년 이익은 22억원이다.", "한빛의 2026년 이익은 22억원이다. 정정 공시에서 한빛은 2026년 손실 22억원을 기록했다."],
  ]) {
    assert.notEqual(verifyOffline(claim, source).verdict, "supported", `${claim} vs ${source}`);
  }
  // Sub-segment & joint-entity attribution
  for (const [claim, source] of [
    ["Comet's revenue was $19M in 2026.", "Comet's and Harbor's combined revenue was $19M in 2026."],
    ["한빛의 2026년 매출은 17억원이다.", "한빛과 누리호의 2026년 합산 매출은 17억원이다."],
  ]) {
    assert.notEqual(verifyOffline(claim, source).verdict, "supported", `${claim} vs ${source}`);
  }
  // Benign attribution must remain supported
  assert.equal(
    verifyOffline("Comet reported revenue of $19M in 2026.", "Comet reported revenue of $19M in 2026, according to Reuters.").verdict,
    "supported",
  );
});
