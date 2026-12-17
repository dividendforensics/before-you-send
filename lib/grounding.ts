// Optional second, independent judge: Amazon Bedrock Guardrails contextual grounding check.
// Runs only when GUARDRAIL_ID is set (a guardrail with a contextual grounding filter).
// It scores how well the claim is grounded in the pasted source, without calling a model.
import "server-only";
import { ApplyGuardrailCommand, BedrockRuntimeClient } from "@aws-sdk/client-bedrock-runtime";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";
import { record } from "./health.ts";

let client: BedrockRuntimeClient | null = null;

export function groundingConfigured(): boolean {
  return Boolean(process.env.GUARDRAIL_ID && (process.env.GUARDRAIL_REGION ?? process.env.BEDROCK_REGION));
}

export function groundingThreshold(): number {
  const t = Number(process.env.GROUNDING_THRESHOLD ?? 0.7);
  return Number.isFinite(t) && t > 0 && t <= 1 ? t : 0.7;
}

/** Grounding score from 0 to 1. score is null when the check is not set up; failed is true when it is set up but the call failed. */
export async function groundingScore(claim: string, source: string): Promise<{ score: number | null; failed: boolean }> {
  if (!groundingConfigured()) return { score: null, failed: false };
  try {
    client ??= new BedrockRuntimeClient({
      region: process.env.GUARDRAIL_REGION ?? process.env.BEDROCK_REGION,
      credentials: fromNodeProviderChain(),
    });
    const out = await client.send(
      new ApplyGuardrailCommand({
        guardrailIdentifier: process.env.GUARDRAIL_ID,
        guardrailVersion: process.env.GUARDRAIL_VERSION ?? "DRAFT",
        source: "OUTPUT",
        content: [
          { text: { text: source.slice(0, 6_000), qualifiers: ["grounding_source"] } },
          { text: { text: "Is this statement true according to the source?", qualifiers: ["query"] } },
          { text: { text: claim.slice(0, 1_200), qualifiers: ["guard_content"] } },
        ],
      }),
    );
    for (const a of out.assessments ?? []) {
      const f = a.contextualGroundingPolicy?.filters?.find((x) => x.type === "GROUNDING");
      if (typeof f?.score === "number") {
        record("grounding", true);
        return { score: f.score, failed: false };
      }
    }
    // The guardrail answered but has no contextual grounding filter: treat as a setup problem.
    record("grounding", false);
    return { score: null, failed: true };
  } catch (err) {
    // Most often: the app's role lacks bedrock:ApplyGuardrail, or the guardrail id or region is wrong.
    console.error("grounding check failed", err);
    record("grounding", false);
    return { score: null, failed: true };
  }
}
