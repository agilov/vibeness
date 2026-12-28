import type { ComponentType } from 'react';
import { point, type Chat } from '@vibeness/sdk/window';

type InChat = ComponentType<{ chat: Chat | null }>;

/** Above the field. An entry that has nothing to say returns null. */
export const AboveComposer = point.list<InChat>('composer.above');
/** Below the field, before the folder: on which computer that is. */
export const ComposerPlace = point.list<InChat>('composer.place');
/** Buttons in the field. */
export const ComposerAction = point.list<InChat>('composer.action');
/** Asked right before a message is sent: what else belongs to its end, such as words that are still being heard. */
export const BeforeSend = point.list<() => string>('composer.before-send');
/** Below the field, on the right: what holds for this chat. */
export const ComposerFooter = point.list<InChat>('composer.footer');
/** Asked about text that is pasted into an empty field. Whoever makes something else of it says true. */
export const Pasted = point.list<(text: string) => boolean>('composer.pasted');
/** Commands of Vibeness, by their names without the slash. They stand with those of the agent, which gets the message as it is. */
export const ComposerCommand = point.map<{ about: string; hint?: string }>('composer.command');
/** In the menu behind the plus. */
export const ComposerMenu = point.map<{
  title: string;
  icon: ComponentType<{ size?: number; className?: string }>;
  /** A letter, together with Ctrl or Cmd. */
  key?: string;
  run(): void;
}>('composer.menu');
