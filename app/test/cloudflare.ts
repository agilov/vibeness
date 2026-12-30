import { SCRIPT } from '../src/hosts/cloudflare.ts';

export const TOKEN = 't'.repeat(40);

/** As much of the API of Cloudflare as this takes. What is put there runs, as it would there. */
export function account({ accounts = [{ id: 'a1', name: 'Ann' }], subdomain = null as string | null, scripts = [] as object[] } = {}) {
  const asked: string[] = [];
  const put: { metadata: any; code: string }[] = [];
  const say = (result: unknown, status = 200) => Response.json({ success: status === 200, result, errors: status === 200 ? [] : [result] }, { status });
  const fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const at = `${init.method} ${url.replace('https://api.cloudflare.com/client/v4', '').replace(/\?.*/, '')}`;
    asked.push(at);
    if ((init.headers as Record<string, string>).authorization !== `Bearer ${TOKEN}`) return say({ code: 10000, message: 'Authentication error' }, 403);
    if (at === 'GET /accounts') return say(accounts);
    if (at === 'GET /accounts/a1/workers/scripts') return say(scripts);
    if (at === 'GET /accounts/a1/workers/subdomain') return subdomain ? say({ subdomain }) : say({ code: 10007, message: 'none' }, 404);
    if (at === 'PUT /accounts/a1/workers/subdomain') return say((({ subdomain } = JSON.parse(String(init.body))), { subdomain }));
    if (at === `PUT /accounts/a1/workers/scripts/${SCRIPT}`) {
      const form = init.body as FormData;
      const metadata = JSON.parse(await (form.get('metadata') as Blob).text());
      put.push({ metadata, code: await (form.get(metadata.main_module) as File).text() });
      return say({});
    }
    if (at === `POST /accounts/a1/workers/scripts/${SCRIPT}/subdomain`) return say(JSON.parse(String(init.body)));
    return say({ code: 7003, message: `No route for ${at}` }, 404);
  };
  return { asked, put, fetch };
}
