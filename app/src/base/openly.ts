import type { AddOptions, Point } from '../kernel/point.ts';
import type { AgentKind, AgentTool, CoreApi as OpenApi, LoginOf } from '../sdk/core.ts';
import type { CoreApi } from '../sdk/internal.ts';
import { clientOf, reading, showAll, showChat, showClient, showProfile, showSummary } from '../sdk/shown.ts';
import type * as open from '../sdk/types.ts';

/** What a feature puts into a place gets to see no more than the feature itself, and says no more than is public. */
const ADDED: Record<string, (value: any) => unknown> = {
  'base.tool': (tool: AgentTool) => ({
    description: tool.description, input: tool.input, required: tool.required,
    ...(tool.offered && { offered: (chat: any) => tool.offered!(showChat(chat)) }),
    run: (args: any, chat: any) => tool.run(args, showChat(chat)),
  }),
  'base.agent': (kind: AgentKind) => ({
    title: kind.title, mark: kind.mark, signIn: kind.signIn, careful: kind.careful,
    command: () => kind.command(),
    ...(kind.env && { env: (profile: LoginOf) => kind.env!(profile) }),
    ...(kind.account && { account: (profile: LoginOf) => kind.account!(profile) }),
  }),
  'base.context': (say: (chat: open.Chat, message: string, info: object) => unknown) => (chat: any, message: string, info: object) => say(showChat(chat), message, Object.freeze({ ...info })),
  'base.can-remove-chat': (may: (chat: open.ChatSummary) => unknown) => (chat: any) => may(showSummary(chat)),
};

/**
 * The public API, made out of the one that the features of Vibeness get. When there is another version of it, the one before is made
 * here, too. Nothing else is handed through, or it would be used and could never change.
 */
export function openly(v: CoreApi): OpenApi {
  return {
    id: v.id,
    get folder() {
      return v.folder;
    },
    add: (point, value, options?: AddOptions) => {
      const change = ADDED[point.id];
      return v.add(point as Point<any, any>, change ? change(value) : value, options);
    },
    read: (point) => reading(v.read(point as Point<any, any>), (value) => value) as any,
    state: (name, initial, options) => v.state(name, initial, options && { ...options, ...(options.view && { view: (value, client) => options.view!(value, showClient(client)) }) }),
    stateOf: (name, initial, options) => v.stateOf(name, initial, options && { ...options, ...(options.view && { view: (value, client) => options.view!(value, showClient(client)) }) }),
    settings: (profile) => reading(v.settings(profile), (all) => Object.freeze({ ...all })),
    action: (name, run) => v.action(name, (args: any, client, profile) => run(args, showClient(client), profile)),
    stream: (name, start) => v.stream(name, (args: any, send: any, client, profile) => start(args, send, showClient(client), profile)),
    every: v.every,
    onStop: v.onStop,
    chats: {
      list: reading(v.chats.list, showAll(showSummary)),
      read: async (id) => {
        const chat = showChat(await v.chats.read(id));
        return v.chats.list.get().find((c) => c.id === id)?.status === 'broken' ? Object.freeze({ ...chat, status: 'broken' }) : chat;
      },
      may: (client, id, what) => v.chats.may(clientOf(client), id, what),
      create: ({ profile, folder, title, agent, wants }) => v.chats.create({ profile, folder, title, agent, wants }),
      send: (id, text) => v.chats.send(id, text),
      stop: (id) => v.chats.stop(id),
    },
    profiles: { list: reading(v.profiles.list, showAll(showProfile)) },
  };
}
