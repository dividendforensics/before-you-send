import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyOffline } from "../lib/claims.ts";

const reversals = [
  ["Acme reported $5 million in profit.", "Acme reported $5 million in losses."],
  ["Acme reported net income of $5 million in 2025.", "Acme reported a net loss of $5 million in 2025."],
  ["Acme reported a profit of $5 million.", "Acme reported $5 million in losses."],
  ["Acme reported earnings of $5 million.", "Acme reported losses of $5 million."],
  ["Acme reported $5 million in net income in 2025.", "Acme reported $5 million in net losses in 2025."],
  ["가온은 2025년 순이익 5억원을 기록했다.", "가온은 2025년 5억원의 순손실을 기록했다."],
  ["가온은 2025년 순이익 5억원을 기록했다.", "가온은 2025년 순손실 5억원을 기록했다."],
  ["가온은 2025년 500만 달러의 이익을 기록했다.", "가온은 2025년 500만 달러의 손실을 기록했다."],
  ["가온은 2025년에 35억 원 흑자를 냈다.", "가온은 2025년에 35억 원 적자를 냈다."],
];
for (const [a,b] of reversals) test("amount-bound inversion: "+a+" vs "+b, () => {
  for (const [claim,source] of [[a,b],[b,a]]) {
    const res = verifyOffline(claim,source);
    assert.equal(res.verdict, "contradicted");
    assert.equal(res.fix, "");
    assert.equal(res.quote, source);
  }
});
test("changes in subject, period, negation, accounting scope or contradictory sources require review", () => {
  const target = "Acme reported a net profit of $5 million in 2025.";
  for (const other of [
    target.replace("Acme","Bravo"), target.replace("2025","2024"),
    target.replace("reported","did not report"), target.replace("net","operating"),
    target.replace("reported","expected"), target.replace("Acme","Another company").replace("profit","loss"),
    target+" "+target.replace("profit","loss"),
  ]) assert.equal(verifyOffline(target,other).verdict, "not_found", other);
  for (const [a] of reversals.filter(([a]) => a.startsWith("가온"))) {
    for (const b of [a.replace("가온","나래"), a.replace("2025","2024"), a.replace("했다","하지 않았다").replace("냈다","내지 않았다")]) {
      assert.equal(verifyOffline(a,b).verdict, "not_found", b);
    }
  }
  assert.equal(verifyOffline(target,target).verdict,"supported");
});

test("a model number, a year or a match time cannot establish an unrelated property or actor", () => {
  const source = "The North Valley 7 tablet has a 6-inch screen and weighs 370 g.";
  for (const [claim,excerpt] of [
    ["The North Valley 7 tablet is waterproof.", source],
    ["The North Valley 7 tablet supports a keyboard.", source],
    ["In June 2025, Green Club scored in the 12th minute.", "Green Club played Blue Team in June 2025. Blue Team scored in the 12th minute."],
    ["Ariana May was born in Easton in 1989.", "Ariana May was born in Weston in 1989. She now lives in Easton."],
  ]) assert.notEqual(verifyOffline(claim,excerpt).verdict,"supported",claim);
  assert.equal(verifyOffline("The North Valley 7 tablet is waterproof.","The North Valley 7 tablet is waterproof.").verdict !== "contradicted",true);
});

test("the quarter number cannot override the direction of the matching percentage", () => {
  const claim = "Northwind Logistics' operating profit rose 4.1% in the third quarter of 2024.";
  const source = "Northwind Logistics reported revenue of KRW 412.7 billion for the third quarter of 2024, up 9.3% from a year earlier, as shipment volumes rose 6%. Operating profit fell 4.1% to KRW 31.2 billion.";
  assert.equal(verifyOffline(claim, source).verdict, "contradicted");
});
