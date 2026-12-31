export const dynamic = "force-dynamic";
export function GET() {
  return Response.json({
    ai: false, grounding: false, last: {}, offlineReview: true,
    setup: {model: "", guardrail: "", build: "offline-review"}
  }, {headers: {"Cache-Control": "no-store"}});
}
