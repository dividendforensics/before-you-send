// Locate a quote inside the pasted source so it can be highlighted, tolerating spacing and case.
export interface Span {
  start: number;
  end: number;
  tone: "for" | "against";
}

export function findSpan(text: string, quote: string): { start: number; end: number } | null {
  const words = quote.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  const esc = words.map((w) =>
    w
      .replace(/[\u2018\u2019\u201C\u201D'"]/g, "\u0000")
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\u0000/g, "[\u2018\u2019\u201C\u201D'\"]"),
  );
  const m = new RegExp(esc.join("\\s+"), "i").exec(text);
  return m ? { start: m.index, end: m.index + m[0].length } : null;
}

/** Split text into plain and highlighted pieces. Overlapping spans keep the first. */
export function pieces(text: string, spans: Span[]): { text: string; tone: Span["tone"] | null }[] {
  const sorted = spans.filter((s) => s.end > s.start).sort((a, b) => a.start - b.start);
  const out: { text: string; tone: Span["tone"] | null }[] = [];
  let at = 0;
  for (const s of sorted) {
    if (s.start < at) continue;
    if (s.start > at) out.push({ text: text.slice(at, s.start), tone: null });
    out.push({ text: text.slice(s.start, s.end), tone: s.tone });
    at = s.end;
  }
  if (at < text.length) out.push({ text: text.slice(at), tone: null });
  return out;
}

/**
 * The answer with accepted corrections swapped in. Matching tolerates spacing, case and quote marks.
 * `missed` lists corrections that could not be placed, so the screen never claims a fix it didn't make.
 */
export function correctedAnswer(
  answer: string,
  fixes: { text: string; fix: string }[],
): { text: string; applied: number; missed: string[] } {
  let out = answer;
  let applied = 0;
  const missed: string[] = [];
  for (const f of fixes) {
    if (!f.fix) continue;
    const span = findSpan(out, f.text.replace(/[.!?]+$/, ""));
    if (!span) {
      missed.push(f.text);
      continue;
    }
    // Keep the sentence's own end mark if the claim text didn't include it.
    const fix = /[.!?]$/.test(out.slice(span.start, span.end)) ? f.fix : f.fix.replace(/[.!?]+$/, "");
    out = out.slice(0, span.start) + fix + out.slice(span.end);
    applied += 1;
  }
  return { text: out, applied, missed };
}
