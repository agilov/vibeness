import type { ModelFacts, Offered } from '@vibeness/sdk/internal';

/** One model of the catalogue, with the little of it that is kept. */
export interface Entry extends ModelFacts {
  id: string;
  name: string;
}
/** Those who make models. Others sell the same ones for prices of their own, and would only be in the way. The first of a name counts. */
const MAKERS = ['anthropic', 'openai', 'google', 'xai', 'deepseek', 'mistral', 'moonshotai', 'zai', 'minimax', 'alibaba'];
const KINDS = ['text', 'image', 'pdf', 'audio', 'video'];

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const amount = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const kinds = (v: unknown): string[] => (Array.isArray(v) ? KINDS.filter((kind) => v.includes(kind)) : []);

/** It comes from elsewhere and agents read of it, so only numbers and words that are known here are taken. */
export function readCatalogue(value: unknown): Entry[] {
  const all = MAKERS.flatMap((maker) => {
    const models = isRecord(value) && isRecord(value[maker]) ? value[maker].models : null;
    return Object.entries(isRecord(models) ? models : {}).flatMap(([id, model]): Entry[] => {
      if (!isRecord(model) || id.length > 200) return [];
      const { name, modalities, limit, cost } = model;
      const of = isRecord(modalities) ? modalities : {};
      const [input, output] = isRecord(cost) ? [amount(cost.input), amount(cost.output)] : [null, null];
      return [{ id, name: typeof name === 'string' ? name.slice(0, 200) : id, input: kinds(of.input), output: kinds(of.output), context: (isRecord(limit) && amount(limit.context)) || null, price: input !== null && output !== null ? { input, output } : null }];
    });
  });
  if (all.length === 0) throw new Error('This is not the catalogue');
  return all;
}

/** Agents leave out the maker and add the effort: “Opus 5.6 (high)” is “Claude Opus 5.6”. */
export const plainName = (name: string): string =>
  name.toLowerCase()
    .replace(/\((?:max|xhigh|extra high|extra|high|medium|low|minimal|default|recommended|thinking|latest)\)/g, ' ')
    .replace(/\b(?:claude|anthropic|openai|google|max|xhigh|extra high|high|medium|low|minimal|thinking)\b/g, ' ')
    .replace(/[^\p{L}\p{N}.]+/gu, ' ')
    .trim();

/** Null unless it is clear which one is meant. */
export function factsOf(catalogue: Entry[], { id, name, about = '' }: Offered): ModelFacts | null {
  const own = id.replace(/\[.*\]$/, '').split(/[/:]/).at(-1)!.toLowerCase();
  // “Default” stands for another one, which is named beside it.
  const wanted = plainName(/^default\b/i.test(name.trim()) ? about.split(/[·,;(]/)[0]! : name);
  // Antigravity has one for each effort: `gemini-4-carbon-high`.
  const without = own.replace(/-(?:max|xhigh|high|medium|low|minimal)$/, '');
  const byId = (wantedId: string) => catalogue.find((m) => m.id.toLowerCase() === wantedId);
  const found = byId(own) ?? byId(without) ?? (/\d/.test(wanted) ? catalogue.find((m) => plainName(m.name) === wanted) : undefined);
  if (!found) return null;
  const { input, output, context, price } = found;
  return { input, output, context, price };
}
