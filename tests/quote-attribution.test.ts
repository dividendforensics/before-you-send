import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyOffline } from "../lib/claims.ts";

test("a quote is not supported simply because the named speaker is mentioned elsewhere", () => {
  const claim='John Smith said "The project is on schedule."';
  for (const source of [
    'Mary Jones said "The project is on schedule." John Smith discussed the budget.',
    'John Smith spoke at the briefing. Mary Jones said "The project is on schedule."',
    'Mary Jones said "The project is on schedule," while John Smith was silent.',
    'Mary Smith said "The project is on schedule." John attended.',
  ]) assert.notEqual(verifyOffline(claim, source).verdict, "supported", source);
  for (const source of [
    'John Smith said "The project is on schedule."',
    'John Smith stated: “The project is on schedule.”',
    '“The project is on schedule,” John Smith said.',
  ]) assert.equal(verifyOffline(claim, source).verdict, "supported", source);
});
