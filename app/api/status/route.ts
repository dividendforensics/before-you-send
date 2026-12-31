import { aiConfigured } from "../../../lib/ai.ts";
import { groundingConfigured } from "../../../lib/grounding.ts";

export const dynamic = "force-dynamic";
export function GET() {
  const ai = aiConfigured();
  const grounding = groundingConfigured();
  return Response.json({
    ai, grounding, last: {}, offlineReview: !ai && !grounding,
    setup: {model: "", guardrail: "", build: "offline-review"}
  }, {headers: {"Cache-Control": "no-store"}});
}
