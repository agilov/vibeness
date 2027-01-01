/** What is known of a model beside what its agent says. Nothing is guessed: what nobody knows is not there. */
export interface ModelFacts {
  /** What goes in, such as `text`, `image`, `pdf`, `audio` and `video`. */
  input: string[];
  output: string[];
  /** So many tokens fit in. */
  context: number | null;
  /** In dollars for a million tokens, as it costs over the API of its maker. */
  price: { input: number; output: number } | null;
}
/** As an agent offers it. */
export interface Offered {
  id: string;
  name: string;
  about?: string;
}

const WORDS: Record<string, string> = { text: 'text', image: 'pictures', pdf: 'PDFs', audio: 'sound', video: 'video' };
const short = (n: number) => (n >= 1_000_000 ? `${Math.round(n / 100_000) / 10}M` : `${Math.round(n / 1_000)}k`);
/** “1M tokens, takes text, pictures and PDFs, $4 in and $20 out” */
export function inWords({ input, output, context, price }: ModelFacts): string {
  const list = (all: string[]) => all.map((kind) => WORDS[kind] ?? kind).join(', ').replace(/, ([^,]+)$/, ' and $1');
  const made = output.filter((kind) => kind !== 'text');
  return [context && `${short(context)} tokens`, input.length > 0 && `takes ${list(input)}`, made.length > 0 && `makes ${list(made)}`, price && `$${price.input} in and $${price.output} out`].filter(Boolean).join(', ');
}
