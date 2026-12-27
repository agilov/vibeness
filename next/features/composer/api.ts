import type { ComponentType } from 'react';
import { point, type Chat } from '@vibeness/sdk/window';

/** Above the field. An entry that has nothing to say returns null. */
export const AboveComposer = point.list<ComponentType<{ chat: Chat | null }>>('composer.above');
/** Buttons in the field. */
export const ComposerAction = point.list<ComponentType<{ chat: Chat | null }>>('composer.action');
