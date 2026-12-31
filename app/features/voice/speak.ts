/** What of an answer can be said aloud. Code, tables and addresses are for the eyes. */
export function speakable(markdown: string): string {
  return markdown
    .replace(/^([ \t]*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n\1\2[`~]*[ \t]*(?=\n|$)|$)/gm, '')
    .replace(/\$\$[\s\S]*?\$\$/g, '')
    .replace(/^[ \t]*\|.*$/gm, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<?\bhttps?:\/\/\S+/g, '')
    .replace(/`+([^`]*)`+/g, '$1')
    .replace(/^[ \t]*(?:#{1,6}|>|[-*+]|\d+[.)])[ \t]+(?:\[[ x]\] )?/gm, '')
    .replace(/^[ \t]*(?:[-*_][ \t]*){3,}$/gm, '')
    .replace(/\*\*|__|~~|(?<![\p{L}\p{N}])[*_](?=\S)|(?<=\S)[*_](?![\p{L}\p{N}])/gu, '')
    // A file is called by its name, and not by the way to it.
    .replace(/(?:[\w.@-]+\/){2,}([\w.@-]+)/g, '$1')
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n\s*/g, '\n')
    .trim();
}

/** The sentences that can be said by now. While it is being written, the last one waits for its end, and so does code. `isEnd`: nothing comes any more. */
export function sentencesOf(text: string, isEnd: boolean): string[] {
  let ready = text;
  if (!isEnd) {
    const fences = [...text.matchAll(/^[ \t]*(?:`{3,}|~{3,})/gm)];
    if (fences.length % 2 === 1) ready = text.slice(0, fences.at(-1)!.index);
    else ready = /^[\s\S]*(?:[.!?…](?=\s)|\n)/.exec(text)?.[0] ?? '';
  }
  return speakable(ready).split(/(?<=[.!?…])\s+|\n/).filter((sentence) => /[\p{L}\p{N}]/u.test(sentence));
}

/** In which language to say it: that of its letters, if the one the user speaks has others. */
export function languageOfText(text: string, spoken: string): string {
  const [own = 'en'] = spoken.toLowerCase().split('-');
  const has = (pattern: RegExp) => (text.match(pattern) ?? []).length > text.length * 0.2;
  const isCyrillic = has(/\p{Script=Cyrillic}/gu);
  if (isCyrillic) return /^(ru|uk|sr|bg|be|mk|kk)$/.test(own) ? spoken : 'ru-RU';
  if (has(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu)) return 'ja-JP';
  if (has(/\p{Script=Han}/gu)) return /^(zh|ja)$/.test(own) ? spoken : 'zh-CN';
  if (has(/\p{Script=Hangul}/gu)) return 'ko-KR';
  // Letters of the Latin alphabet may be of many. Whoever speaks one with others is most likely answered in English.
  return /^(ru|uk|bg|be|mk|kk|ja|zh|ko|ar|he|hi|th|el)$/.test(own) && has(/\p{Script=Latin}/gu) ? 'en-US' : spoken;
}
