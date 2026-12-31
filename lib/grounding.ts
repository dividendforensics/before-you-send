// Explicitly unavailable. A null score must not be presented as evidence.
export function groundingConfigured(): boolean { return false; }
export function groundingThreshold(): number {
  const t = Number(process.env.GROUNDING_THRESHOLD ?? 0.7);
  return Number.isFinite(t) && t > 0 && t <= 1 ? t : 0.7;
}
export async function groundingScore(_claim: string, _source: string): Promise<{ score: number | null; failed: boolean }> {
  return { score: null, failed: false };
}
