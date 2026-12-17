// Remembers whether the last AI and grounding calls in this server instance worked,
// so /api/status can show a broken setup instead of failing silently.
type State = "never" | "ok" | "failed";
const last: Record<"ai" | "grounding", { state: State; at: string }> = {
  ai: { state: "never", at: "" },
  grounding: { state: "never", at: "" },
};

export function record(which: "ai" | "grounding", ok: boolean): void {
  last[which] = { state: ok ? "ok" : "failed", at: new Date().toISOString() };
}

export function lastCalls() {
  return { ai: { ...last.ai }, grounding: { ...last.grounding } };
}
