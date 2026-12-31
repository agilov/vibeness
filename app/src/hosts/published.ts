/** Which of the releases on GitHub a server gets that is set up from here. */
import { TALK } from './link.ts';

const REPOSITORY = 'agilov/vibeness';
/** The files of the newest release that is not a prerelease. It serves as the update server. */
export const NEWEST = `https://github.com/${REPOSITORY}/releases/latest/download/`;
/** Beside the archives of every release: what `release.json` in it says (`scripts/pack-server.ts`). */
export const ABOUT = 'release.json';

type Get = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * Our own version, if it is published. A build from development is not, and gets the newest one that speaks as we do, also one that is only
 * a prerelease. It does not have to be of the same version: the desktop only ever brings a server upwards, and only with what our key has signed.
 */
export async function versionFor(own: string, talk = TALK, get: Get = fetch): Promise<string> {
  const ask = async (url: string) => {
    const response = await get(url, { headers: { 'user-agent': 'Vibeness' }, signal: AbortSignal.timeout(20_000) }).catch(() => null);
    if (response?.ok) return response;
    if (response?.status === 404) return null;
    throw new Error(`GitHub does not say which releases of Vibeness there are${response ? ` (${response.status})` : ', and cannot be reached from this computer'}`);
  };
  const aboutOf = async (version: string) => {
    const response = await ask(`https://github.com/${REPOSITORY}/releases/download/v${version}/${ABOUT}`);
    return response && ((await response.json()) as { talk?: number });
  };
  if ((await aboutOf(own))?.talk === talk) return own;
  const response = await ask(`https://api.github.com/repos/${REPOSITORY}/releases?per_page=30`);
  const all = response ? ((await response.json()) as Array<{ tag_name: string; assets: Array<{ name: string }> }>) : [];
  const versions = all.filter((r) => /^v\d[\w.+-]*$/.test(r.tag_name) && r.assets.some((a) => a.name === ABOUT)).map((r) => r.tag_name.slice(1));
  for (const version of versions) if ((await aboutOf(version))?.talk === talk) return version;
  throw new Error(
    versions.length === 0
      ? `No release of Vibeness for servers is published yet, and this one (${own}) is not either. One has to be published first, a prerelease is enough: docs/RELEASE.md`
      : `None of the published releases of Vibeness speaks as this one does (${own}): the newest is ${versions[0]}. Update Vibeness on this computer, or publish a prerelease of this one: docs/RELEASE.md`,
  );
}
