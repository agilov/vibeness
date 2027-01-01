import { feature, idThere, PromptContext } from '@vibeness/sdk/internal';
import { RECORDED } from './recorded.ts';

const ALOUD = 'The user is talking with you now: what they say is written down by a program and may have mistakes, and your answer is read aloud to them. Answer in a few plain sentences, as one speaks. Leave out code, tables and long lists unless they ask to see something; what you do with your tools is not read.';
const HEAR = `The files called “${RECORDED} …” are recordings of the user speaking, and what they say is the message. If you cannot hear files of sound yourself, have them written down by a program of this computer, such as whisper, if there is one. If there is none, say so, and do not guess what was said.`;
const OVER = 'The user reads your answers again.';

export default feature((v) => {
  /** Chats that somebody is talking in. It is said once, and once more when it is over. */
  const talking = new Set<string>();
  /** Somebody begins a chat by talking: it is the next one with a first message, and that comes at once. */
  let begins = 0;
  v.action('talks', ({ chat, on }: { chat: string | null; on: boolean }, client) => {
    if (client.kind !== 'owner') throw new Error('Only in the window of the owner');
    if (chat === null) return void (begins = on === true ? Date.now() : 0);
    if (on === true) talking.add(idThere(chat));
    else talking.delete(idThere(chat));
  });
  v.add(PromptContext, ({ id, messages }) => {
    const last = messages.flatMap((m) => m.context ?? []).findLast((c) => c.feature === v.id)?.text;
    if (begins > Date.now() - 10_000 && !messages.some((m) => m.role === 'agent')) {
      begins = 0;
      talking.add(id);
    }
    if (talking.has(id)) return last === ALOUD ? null : ALOUD;
    return last === ALOUD ? OVER : null;
  }, { name: 'talks' });
  v.add(PromptContext, (_, __, { files }) => (files.some((name) => name.startsWith(RECORDED)) ? HEAR : null), { name: 'recorded' });
});
