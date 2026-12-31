// The review branch never creates a Bedrock client, even with ambient credentials.
import type { createAmazonBedrock } from "@ai-sdk/amazon-bedrock";

type ReviewModel = ReturnType<ReturnType<typeof createAmazonBedrock>>;
export function aiModel(): ReviewModel | null { return null; }
export function aiConfigured(): boolean { return false; }
