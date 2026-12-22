import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Package under test; specs never depend on the directory Playwright was started from. */
export const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** User-authored browser tools of the playground project. */
export const WEB_TOOLS_DIR = path.join(PACKAGE_ROOT, '.vibeness', 'web-devtools');
