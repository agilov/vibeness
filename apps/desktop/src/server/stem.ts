/**
 * Brings the forms of a Russian word to one stem: «тема», «темы», «темами» → «тем». The search engine
 * of SQLite does this for English only. Follows the Snowball algorithm, http://snowballstem.org.
 */

const VOWEL = 'аеиоуыэюя';
const REFLEXIVE = /(ся|сь)$/;
const GERUND = /((?<=[ая])(вшись|вши|в)|ившись|ывшись|ивши|ывши|ив|ыв)$/;
const ADJECTIVE = /(ими|ыми|его|ого|ему|ому|ее|ие|ые|ое|ей|ий|ый|ой|ем|им|ым|ом|их|ых|ую|юю|ая|яя|ою|ею)$/;
const PARTICIPLE = /((?<=[ая])(ем|нн|вш|ющ|щ)|ивш|ывш|ующ)$/;
const VERB =
  /((?<=[ая])(ете|йте|ешь|нно|ла|на|ли|ем|ло|но|ет|ют|ны|ть|й|л|н)|уйте|ейте|ила|ыла|ена|ите|или|ыли|ило|ыло|ено|ует|уют|ены|ить|ыть|ишь|ей|уй|ил|ыл|им|ым|ен|ят|ит|ыт|ую|ю)$/;
const NOUN =
  /(иями|иях|иям|ием|ией|ями|ами|ев|ов|ие|ье|еи|ии|ей|ой|ий|ям|ем|ам|ом|ах|ях|ию|ью|ия|ья|а|е|и|й|о|у|ы|ь|ю|я)$/;
const DERIVATIONAL = /ость?$/;

export function stemRussian(word: string): string {
  const w = word.toLowerCase().replaceAll('ё', 'е');
  const first = [...w].findIndex((c) => VOWEL.includes(c));
  if (first === -1 || !/^[а-я]+$/.test(w)) return w;
  const start = w.slice(0, first + 1);
  let rest = w.slice(first + 1);
  const drop = (ending: RegExp) => {
    const next = rest.replace(ending, '');
    const dropped = next !== rest;
    rest = next;
    return dropped;
  };

  if (!drop(GERUND)) {
    drop(REFLEXIVE);
    if (drop(ADJECTIVE)) drop(PARTICIPLE);
    else if (!drop(VERB)) drop(NOUN);
  }
  drop(/и$/);
  // Only a derivational suffix, not the root itself, as in «гость».
  if (new RegExp(`[${VOWEL}][^${VOWEL}].*[${VOWEL}]`).test(rest)) drop(DERIVATIONAL);
  if (!drop(/ь$/) && drop(/(ейше|ейш)$/)) drop(/н$/);
  rest = rest.replace(/нн$/, 'н');
  // Beyond Snowball: «деплой» and «деплоя» would differ by this letter.
  if (rest.length > 2) drop(new RegExp(`[${VOWEL}]$`));
  return start + rest;
}

/** The text with every Russian word replaced by its stem, for the index. */
export const stemText = (text: string) => text.replace(/[а-яё]+/gi, stemRussian);
