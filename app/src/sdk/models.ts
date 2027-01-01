/** Models as agents offer them, and as people know them. */
import type { Option } from '../base/chat.ts';

/** As an agent offers it. */
export interface Offered {
  id: string;
  name: string;
  about?: string;
}

/** One model as people know it. Some agents have a model for every effort, others one option beside the model. */
export interface Model {
  name: string;
  /** Of the agent, with the effort they stand for; the first is the usual one. */
  variants: Array<{ id: string; tier: string }>;
  about?: string;
  /** A newer one of the same series is there, or its name says so. */
  isOld: boolean;
}

const TIERS = ['Default', 'Minimal', 'Low', 'Medium', 'High', 'XHigh', 'Extra', 'Max'];
const TIER = /\s*(?:\((max|xhigh|extra high|extra|high|medium|low|minimal|default)\)|\b(max|xhigh|extra high|high|medium|low|minimal|default))$/i;

export function tierOf(raw: string): string {
  const name = raw.trim().replace(/^(?:thinking|effort|reasoning)\s*[:-]\s*/i, '');
  if (/^extra high$/i.test(name)) return 'XHigh';
  return TIERS.find((t) => t.toLowerCase() === name.toLowerCase()) ?? name.charAt(0).toUpperCase() + name.slice(1);
}

function versionOf(name: string): { series: string; version: number } | null {
  const found = /\b([a-z]+)\s+(\d+(?:\.\d+)?)\b/i.exec(name);
  if (found) return { series: found[1]!.toLowerCase(), version: Number(found[2]) };
  const before = /^(\d+(?:\.\d+)?)\s+([a-z]+)\b/i.exec(name);
  return before && { series: before[2]!.toLowerCase(), version: Number(before[1]) };
}

export function modelsOf(option: Option | undefined): Model[] {
  const found = new Map<string, Model>();
  for (const { id, name, about } of option?.choices ?? []) {
    const tier = TIER.exec(name.trim());
    const base = (tier && name.trim().slice(0, tier.index).trim()) || name.trim();
    const model = found.get(base) ?? { name: base, variants: [], about, isOld: /legacy|deprecated/i.test(`${name} ${about ?? ''}`) };
    model.variants.push({ id, tier: tier && base !== name.trim() ? tierOf(tier[1] ?? tier[2]!) : '' });
    found.set(base, model);
  }
  const models = [...found.values()];
  const newest = new Map<string, number>();
  for (const { name } of models) {
    const v = versionOf(name);
    if (v) newest.set(v.series, Math.max(v.version, newest.get(v.series) ?? 0));
  }
  for (const model of models) {
    model.variants.sort((a, b) => TIERS.indexOf(a.tier) - TIERS.indexOf(b.tier));
    const v = versionOf(model.name);
    model.isOld ||= v !== null && v.version < newest.get(v.series)!;
  }
  // A few are quickly looked through, and hiding one is no help.
  const old = models.filter((m) => m.isOld).length;
  if (models.length <= 5 || old < 2 || old === models.length) for (const model of models) model.isOld = false;
  return models;
}

/** Of several variants, the medium one is meant when none is named. */
export const usualOf = ({ variants }: Model): string => (variants.find((v) => v.tier === 'Medium') ?? variants[0]!).id;
