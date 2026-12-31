import type { ComponentType } from 'react';
import type { Point } from '../kernel/point.ts';
import { reading, showAgent, showAll, showCall, showChat, showClient, showMessage, showProfile, showSummary } from '../sdk/shown.ts';
import type * as open from '../sdk/types.ts';
import type { WindowApi as OpenApi } from '../sdk/window.tsx';
import type { WindowApi } from '../sdk/window-internal.tsx';

const chatOf = (chat: any) => chat && showChat(chat);
/** One component for each that is added, or React would begin anew with every drawing. */
const withProps = (View: ComponentType<any>, change: (props: any) => object) =>
  function Shown(props: object) {
    return <View {...change(props)} />;
  };
const inChat = (View: ComponentType<any>) => withProps(View, ({ chat, ...props }) => ({ ...props, chat: chatOf(chat) }));

/** What a feature puts into a place gets to see no more than the feature itself. */
const ADDED: Record<string, (value: any) => unknown> = {
  ...Object.fromEntries(['desktop.banner', 'desktop.title', 'composer.above', 'composer.action', 'composer.footer', 'composer.place', 'window.feed', 'window.composer'].map((id) => [id, inChat])),
  'sidebar.chat-mark': (View) => withProps(View, ({ chat, ...props }) => ({ ...props, chat: showSummary(chat) })),
  'feed.message-footer': (View) => withProps(View, ({ chat, message, ...props }) => ({ ...props, chat: chatOf(chat), message: showMessage(message) })),
  'window.chat-action': (action) => ({ ...action, isFor: (chat: any) => action.isFor(showSummary(chat)) }),
  'feed.tool': (look) => ({
    match: (call: any) => look.match(showCall(call)),
    ...(look.label && { label: (call: any) => look.label(showCall(call)) }),
    ...(look.Body && { Body: withProps(look.Body, ({ call, ...props }) => ({ ...props, call: showCall(call) })) }),
  }),
};

const nothing = <T,>(value: T): T => value;

/** The public API, made out of the one that the features of Vibeness get. See `src/base/openly.ts`. */
export function openly(v: Omit<WindowApi, 'base'>): OpenApi {
  const { profile, chat, page, panel, draft, folder, here } = v.app;
  const lives = new Map<string, ReturnType<OpenApi['chats']['live']>>();
  return {
    id: v.id,
    add: (point, value, options) => {
      const change = ADDED[point.id];
      return v.add(point as Point<any, any>, change ? change(value) : value, options);
    },
    read: (point) => reading(v.read(point as Point<any, any>), nothing) as any,
    live: (name) => reading(v.live<any>(name), nothing),
    follow: v.follow,
    kept: v.kept,
    call: (action, args) => v.call(action, args),
    settings: reading(v.settings, (all) => Object.freeze({ ...all })),
    onStop: v.onStop,
    client: reading(v.client, showClient),
    connected: reading(v.connected, nothing),
    profiles: reading(v.profiles, showAll(showProfile)),
    agents: reading(v.agents, showAll(showAgent)),
    chats: {
      list: reading(v.chats.list, showAll(showSummary)),
      live: (id) => {
        let live = lives.get(id);
        // Before its beginning has arrived, nothing is known of it.
        if (!live) lives.set(id, (live = reading(v.chats.live(id), (now): open.Chat | undefined => (now.at === 0 ? undefined : showChat(now)))));
        return live;
      },
      create: ({ folder, title, agent, wants }) => v.chats.create({ folder, title, agent, wants }),
      send: (id, text, chips) => v.chats.send(id, text, chips),
      stop: (id) => v.chats.stop(id),
      rename: (id, title) => v.chats.rename(id, title),
    },
    app: { profile, chat, page, panel, draft, folder, host: reading(here, nothing) },
  };
}
