/** A chat of another computer has its name in front. No chat of this one has the sign in between. */
const APART = '~';

export const idAt = (host: string, id: string): string => `${host}${APART}${id}`;

/** The host of a chat, or null for this computer. */
export function hostOf(chat: string | null | undefined): string | null {
  const at = chat?.indexOf(APART) ?? -1;
  return at === -1 ? null : chat!.slice(0, at);
}
export const idThere = (chat: string): string => chat.slice(chat.indexOf(APART) + 1);
