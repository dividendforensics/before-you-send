import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { aiConfigured, aiModel } from "../lib/ai.ts";
import { groundingConfigured, groundingScore } from "../lib/grounding.ts";
import { GET } from "../app/api/status/route.ts";

const inert = {
  BEDROCK_REGION: "local-fixture", GUARDRAIL_ID: "synthetic",
  GUARDRAIL_REGION: "local-fixture", BEDROCK_MODEL_ID: "synthetic-model",
  AI_MODEL_ID: "synthetic-model"
};
test("No paid provider even with provider settings present", async () => {
  const original = new Map(Object.keys(inert).map(k => [k, process.env[k]]));
  try {
    Object.assign(process.env, inert);
    assert.equal(aiConfigured(), false);
    assert.equal(aiModel(), null);
    assert.equal(groundingConfigured(), false);
    assert.deepEqual(await groundingScore("synthetic", "synthetic"), {score:null,failed:false});
    const status = await GET().json();
    assert.equal(status.offlineReview,true);
    assert.equal(status.ai,false);
    assert.equal(status.grounding,false);
    assert.ok(!JSON.stringify(status).includes("synthetic"));
  } finally {
    for (const [k,v] of original) if(v===undefined)delete process.env[k];else process.env[k]=v;
  }
});
test("Remote evaluation requests stop before a network connection",()=>{
  const r=spawnSync(process.execPath,["--experimental-strip-types","eval/run.ts"],{
    env:{...process.env,BYS_URL:"https://example.invalid"},encoding:"utf8",timeout:9000
  });
  assert.equal(r.status,1);
  assert.match(r.stderr,/Remote evaluation is disabled in this review branch/);
});

test("The HTTP smoke helper is an offline refusal with no executable network code",async()=>{
  const { readFileSync } = await import("node:fs");
  const body=readFileSync(new URL("../eval/smoke.sh",import.meta.url),"utf8");
  const commands=body.split(/\r?\n/).map(line=>line.trim()).filter(line=>line && !line.startsWith("#"));
  assert.deepEqual(commands,[
    "printf '%s\\n' 'HTTP smoke checks are disabled in this review branch. Run npm test locally.' >&2",
    "exit 64"
  ]);
});
