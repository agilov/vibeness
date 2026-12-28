/** Fails to compile when what the package says about the design system is not so. */
import * as real from '@vibeness/ui';
import type * as said from '../src/devtools/package/ui.d.ts';

export const check: typeof said = real;
