export interface Template {
  id: string;
  name: string;
  /** `{{word}}` is a place to fill in. */
  text: string;
}
const PLACE = /\{\{\s*([^{}]+?)\s*\}\}/g;
export const placesOf = (text: string): string[] => [...new Set([...text.matchAll(PLACE)].map((m) => m[1]!))];
export const fill = (text: string, values: Record<string, string>): string => text.replace(PLACE, (all, name: string) => values[name] || all);
/** What is typed behind the slash. */
export const slashOf = (name: string): string => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');

/** What somebody else has exported. Anything may stand in a file. */
export function read(json: string): Array<Omit<Template, 'id'>> {
  let value: any;
  try {
    value = JSON.parse(json);
  } catch {
    throw new Error('This is not a JSON file');
  }
  const list = Array.isArray(value) ? value : value?.templates;
  if (!Array.isArray(list)) throw new Error('There are no templates in this file');
  const good = list.filter((t) => typeof t?.name === 'string' && typeof t.text === 'string' && slashOf(t.name) && t.text.trim());
  if (good.length === 0) throw new Error('There are no templates in this file');
  return good.map(({ name, text }) => ({ name: name.trim().slice(0, 80), text }));
}
