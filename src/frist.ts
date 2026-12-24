const STEP = 250;
/**
 * Eine Frist, die nur zählt, solange dieser Prozess auch drankommt. Startet Windows ein Programm und prüft der Virenschutz es erst, steht hier so lange alles still,
 * auf einem ausgelasteten Rechner viele Sekunden. In dieser Zeit könnte eine Antwort längst da sein, und gleich danach „hat nicht geantwortet“ zu melden wäre falsch.
 * Zurück kommt, was sie abbricht.
 */
export function frist(ms: number, late: () => void): () => void {
  let left = ms, last = performance.now();
  const t = setInterval(() => {
    const now = performance.now();
    left -= Math.min(now - last, 2 * STEP); last = now;
    if (left <= 0) { clearInterval(t); late(); }
  }, Math.min(STEP, ms));
  return () => clearInterval(t);
}
