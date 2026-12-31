/** What the conversation with Claude is made of, as `/context` has it. The largest first. */
export interface ContextPart {
  name: string;
  tokens: number;
  /** What it is made of in turn, as far as that is known. */
  inside: Array<{ name: string; tokens: number }>;
}
