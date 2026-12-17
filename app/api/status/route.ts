import { createHash } from "node:crypto";
import { aiConfigured } from "@/lib/ai";
import { groundingConfigured } from "@/lib/grounding";
import { lastCalls } from "@/lib/health";

export const dynamic = "force-dynamic";

// "configured" says the settings are there; "last" says whether the last real call in this server instance worked.
// "setup" lets the evaluation runner tell runs apart: the model id, a fingerprint of the guardrail
// settings (not the id itself) and an optional build label (APP_BUILD).
export function GET() {
  const last = lastCalls();
  const guardrail = process.env.GUARDRAIL_ID
    ? createHash("sha256")
        .update(`${process.env.GUARDRAIL_ID}:${process.env.GUARDRAIL_VERSION ?? "DRAFT"}:${process.env.GROUNDING_THRESHOLD ?? "0.7"}`)
        .digest("hex")
        .slice(0, 12)
    : "";
  return Response.json({
    ai: aiConfigured(),
    grounding: groundingConfigured(),
    last,
    setup: {
      model: process.env.BEDROCK_MODEL_ID ?? process.env.AI_MODEL_ID ?? "",
      guardrail,
      build: process.env.APP_BUILD ?? "",
    },
  });
}
