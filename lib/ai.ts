// Server-side only. Connects to Amazon Bedrock through the Amplify Gen 3 Bedrock integration.
// The integration injects BEDROCK_REGION (and BEDROCK_MODEL_ID when a model is pinned);
// otherwise set AI_MODEL_ID with `aws amplifygen3 var set`. No model id is hardcoded.
import "server-only";
import { createAmazonBedrock } from "@ai-sdk/amazon-bedrock";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";

export function aiModel() {
  const region = process.env.BEDROCK_REGION;
  const modelId = process.env.BEDROCK_MODEL_ID ?? process.env.AI_MODEL_ID;
  if (!region || !modelId) return null;
  const bedrock = createAmazonBedrock({ region, credentialProvider: fromNodeProviderChain() });
  return bedrock(modelId);
}

export function aiConfigured(): boolean {
  return Boolean(process.env.BEDROCK_REGION && (process.env.BEDROCK_MODEL_ID ?? process.env.AI_MODEL_ID));
}
