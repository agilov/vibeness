import type { Chat, Message } from '../base/chat.ts';
import type { Draft, NewChip } from './types.ts';

async function sentFile(address: string): Promise<string> {
  const response = await fetch(address);
  // Its words would go to the agent in place of the file.
  if (!response.ok) throw new Error('A file of this message is not there any more');
  const reader = new FileReader();
  const read = new Promise<string>((resolve, reject) => {
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new Error('A file of this message cannot be read'));
  });
  reader.readAsDataURL(await response.blob());
  return read;
}

/** What was sent, as it was written. `addressOf`: of a file of the chat (`v.base.file`). */
export const draftOfMessage = async (chat: Chat, { parts, chips = [] }: Message, addressOf: (chat: string, file: string) => string): Promise<Draft> => ({
  text: parts.map((p) => (p.type === 'text' ? p.text : '')).join(''),
  chips: await Promise.all(chips.map(async (c): Promise<NewChip> => (c.kind === 'file' ? { kind: 'file', name: c.name, type: c.type, data: await sentFile(addressOf(chat.id, c.id)) } : c))),
});

/** Something more at the end of what is being written. */
export const withChip = ({ text, chips }: Draft, chip: NewChip): Draft => ({ text: `${text}${text && !/\s$/.test(text) ? ' ' : ''}\uFFFC `, chips: [...chips, chip] });
/** What comes back goes before what was typed in the meantime. */
export const before = ({ text, chips }: Draft, now: Draft): Draft => (now.chips.length === 0 && now.text.trim() === '' ? { text, chips } : { text: `${text}\n${now.text}`, chips: [...chips, ...now.chips] });
