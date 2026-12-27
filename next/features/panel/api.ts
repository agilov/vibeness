import type { ComponentType } from 'react';
import { point } from '@vibeness/sdk/window';

/** A card on the deck of Web DevTools. */
export const Card = point.map<{ title: string; render: ComponentType }>('panel.card');
