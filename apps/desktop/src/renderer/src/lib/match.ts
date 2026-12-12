/** Rank by how well every word of the query appears in the text; null when it doesn't match. */
export function matchScore(text: string, query: string): number | null {
  const t = text.toLowerCase();
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  let score = 0;
  for (const w of words) {
    const i = t.indexOf(w);
    if (i < 0) return null;
    score += i === 0 ? 0 : t[i - 1] === " " || t[i - 1] === "/" ? 1 : 2;
  }
  return score;
}
