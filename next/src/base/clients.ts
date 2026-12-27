/**
 * Who is connected. The window of the owner may do everything, the panel on a page sees the chats of its
 * project, a website has one chat.
 */
export type Client =
  | { kind: 'owner' }
  | { kind: 'project'; folder: string }
  | { kind: 'guest'; chat: string };

export const OWNER: Client = { kind: 'owner' };

export function seesFolder(client: Client, folder: string): boolean {
  return client.kind === 'owner' || (client.kind === 'project' && (folder === client.folder || folder.startsWith(`${client.folder}/`)));
}

export function seesChat(client: Client, chat: { id: string; folder: string }): boolean {
  return client.kind === 'guest' ? client.chat === chat.id : seesFolder(client, chat.folder);
}
