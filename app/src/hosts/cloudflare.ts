/**
 * Puts the relay into the account of the user at Cloudflare (`relay/worker.ts`), where the free plan is enough. The token is used for
 * this alone and is kept nowhere.
 */
import { randomBytes } from 'node:crypto';
import { isRecord } from './untrusted.ts';

const API = 'https://api.cloudflare.com/client/v4';
export const SCRIPT = 'vibeness-relay';
/** Changes only with the classes of the Worker. */
const MIGRATION = 'v1';
const COMPATIBLE = '2026-12-01';
/** No such script, and no address for the scripts of this account. */
const NOTHING = 10007;

export interface CloudflareOptions {
  token: string;
  /** Asked for only if the token is for several. */
  account?: string;
  /** That of the relay. */
  key: string;
  /** The Worker, in one file. */
  code: string;
  /** Whether there may be one already, which gets this key instead of its own. */
  replace: boolean;
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
}
export type Put = { url: string } | { accounts: Array<{ id: string; name: string }> } | { exists: true };

class Refusal extends Error {
  constructor(message: string, readonly code: number) {
    super(message);
  }
}

export async function putOnCloudflare({ token, account, key, code, replace, fetch: ask = fetch }: CloudflareOptions): Promise<Put> {
  if (!/^[\w-]{20,200}$/.test(token)) throw new Error('This is not a token of Cloudflare. Copy it again');
  const call = async (method: string, path: string, body?: object | FormData): Promise<any> => {
    const isForm = body instanceof FormData;
    const response = await ask(`${API}${path}`, {
      method, signal: AbortSignal.timeout(60_000),
      headers: { authorization: `Bearer ${token}`, ...(body && !isForm && { 'content-type': 'application/json' }) },
      ...(body && { body: isForm ? body : JSON.stringify(body) }),
    }).catch(() => {
      throw new Error('Cloudflare cannot be reached');
    });
    const said: unknown = await response.json().catch(() => null);
    if (isRecord(said) && said.success === true) return said.result;
    const [first] = isRecord(said) && Array.isArray(said.errors) ? said.errors : [];
    const reason = isRecord(first) ? String(first.message).slice(0, 300) : `it has answered with ${response.status}`;
    if (response.status === 401 || response.status === 403) throw new Refusal(`Cloudflare does not allow this with the token: ${reason}. Create one with the link above, without changing its permissions`, 0);
    throw new Refusal(`Cloudflare says: ${reason}`, isRecord(first) ? Number(first.code) : 0);
  };
  const orNull = (error: unknown) => {
    if (error instanceof Refusal && error.code === NOTHING) return null;
    throw error;
  };

  const accounts = ((await call('GET', '/accounts?per_page=50')) as Array<{ id: string; name: string }>).map(({ id, name }) => ({ id: String(id), name: String(name).slice(0, 100) }));
  if (accounts.length === 0) throw new Error('The token is for no account. Create one with the link above, without changing its permissions');
  const own = accounts.length === 1 ? accounts[0]! : accounts.find((a) => a.id === account);
  if (!own) return { accounts };
  const workers = `/accounts/${encodeURIComponent(own.id)}/workers`;

  const there = ((await call('GET', `${workers}/scripts`)) as Array<{ id: string; migration_tag?: string }>).find((s) => s.id === SCRIPT);
  if (there && !replace) return { exists: true };
  // Before anything is there, so that nothing is left behind if this fails.
  const known = (await call('GET', `${workers}/subdomain`).catch(orNull)) as { subdomain?: string } | null;
  const { subdomain } = known?.subdomain ? known : ((await call('PUT', `${workers}/subdomain`, { subdomain: `relay-${randomBytes(5).toString('hex')}` })) as { subdomain: string });

  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify({
    main_module: 'worker.js',
    compatibility_date: COMPATIBLE,
    bindings: [{ type: 'durable_object_namespace', name: 'ROOMS', class_name: 'HostRoom' }, { type: 'secret_text', name: 'RELAY_KEY', text: key }],
    ...(there?.migration_tag !== MIGRATION && { migrations: { ...(there?.migration_tag && { old_tag: there.migration_tag }), new_tag: MIGRATION, steps: [{ new_sqlite_classes: ['HostRoom'] }] } }),
  })], { type: 'application/json' }));
  form.append('worker.js', new File([code], 'worker.js', { type: 'application/javascript+module' }));
  await call('PUT', `${workers}/scripts/${SCRIPT}`, form);
  await call('POST', `${workers}/scripts/${SCRIPT}/subdomain`, { enabled: true, previews_enabled: false });
  return { url: `https://${SCRIPT}.${subdomain}.workers.dev` };
}
