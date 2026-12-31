/** Remembers an answer for a moment, also a bad one: such as for questions that start a program each time. */
export function keptFor<A, T>(ms: number, keyOf: (of: A) => string, ask: (of: A) => Promise<T>): (of: A) => Promise<T> {
  const known = new Map<string, { at: number; answer: Promise<T> }>();
  return async (of) => {
    const key = keyOf(of);
    const kept = known.get(key);
    if (kept && Date.now() - kept.at < ms) return kept.answer;
    const answer = ask(of);
    known.set(key, { at: Date.now(), answer });
    return answer;
  };
}
