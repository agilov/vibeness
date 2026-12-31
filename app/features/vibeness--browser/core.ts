import http from 'node:http';
import https from 'node:https';
import { feature } from '@vibeness/sdk';
import { addressOf } from './address.ts';

/** `answers`: whether there is a server. `refuses`: it does not let itself be shown inside of another page. */
export interface Look {
  answers: boolean;
  refuses: boolean;
}

export default feature((v) => {
  /** The window cannot find this out: a frame that shows nothing looks the same for all reasons. */
  v.action('look', ({ url }: { url: string }, client): Promise<Look> => {
    if (client.kind !== 'owner') throw new Error('Only in the window of the owner');
    const at = addressOf(String(url));
    if (!at) throw new Error('Only addresses of this computer');
    return new Promise((resolve) => {
      const isSecure = at.startsWith('https:');
      // Its certificate is one that somebody has made here.
      const request = (isSecure ? https : http).get(at, { headers: { accept: 'text/html' }, timeout: 8_000, ...(isSecure && { rejectUnauthorized: false }) }, (answer) => {
        const { 'x-frame-options': options, 'content-security-policy': policy } = answer.headers;
        const ancestors = /frame-ancestors([^;]*)/i.exec(String(policy ?? ''))?.[1];
        answer.destroy();
        resolve({ answers: true, refuses: /deny|sameorigin/i.test(String(options ?? '')) && ancestors === undefined || (ancestors !== undefined && !/\*(?:\s|$)|localhost|127\.0\.0\.1/.test(ancestors)) });
      });
      request.on('timeout', () => request.destroy());
      request.on('error', () => resolve({ answers: false, refuses: false }));
    });
  });
});
