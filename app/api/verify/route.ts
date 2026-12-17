import { allowAi, clientIp } from "@/lib/rate-limit";
import { LIMITS, type BedrockCalls } from "@/lib/types";
import { verifyClaim } from "@/lib/verify";

/** One log line per request for cost measuring: counts and timing only, never the claim, source or address. */
function logCalls(mode: string, calls: BedrockCalls, limited: string, started: number) {
  console.log(JSON.stringify({ route: "verify", mode, ...calls, limited, ms: Date.now() - started }));
}

export async function POST(req: Request) {
  const started = Date.now();
  let claim = "";
  let context = "";
  let excerpt = "";
  try {
    const body = await req.json();
    claim = String(body?.claim ?? "").slice(0, 1000);
    context = String(body?.context ?? "").slice(0, 200);
    excerpt = String(body?.excerpt ?? "").slice(0, LIMITS.excerptChars);
  } catch {
    return Response.json({ error: "Send JSON with `claim` and `excerpt`." }, { status: 400 });
  }
  if (!claim.trim() || excerpt.trim().length < 20) {
    return Response.json({ error: "Paste the part of the source that should back this claim." }, { status: 400 });
  }
  // Only a well-formed request counts toward the limits. Over a limit, Bedrock is skipped and the
  // built-in rules answer (free), so the app never stops working.
  const allowance = allowAi(clientIp(req));
  const result = await verifyClaim(claim, context, excerpt, allowance);
  logCalls(result.mode, result.calls ?? { judge: 0, fixRecheck: 0, guardrail: 0 }, result.limited ?? "", started);
  return Response.json(result);
}
