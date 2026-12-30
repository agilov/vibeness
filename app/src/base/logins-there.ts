/**
 * Which login the agents of a server use, for the desktops it belongs to. From there only two can be chosen, that of the server and a separate
 * one for the profile, and no folder is named.
 */
import type { Entry } from '../kernel/point.ts';
import { within } from '../kernel/point.ts';
import type { AgentKind, LoginOf } from '../sdk/internal.ts';
import type { Account } from '../sdk/types.ts';
import type { Login, Logins } from './logins.ts';
import type { Profiles } from './profiles.ts';

export const CHOICES = ['computer', 'own'] as const;
export type LoginChoice = (typeof CHOICES)[number];

export interface LoginThere {
  /** `folder`: somebody has set one there by hand. Null: the agent has one login for everybody, and there is nothing to choose. */
  login: LoginChoice | 'folder' | null;
  /** Null: it cannot be found out. */
  account: Account | null;
  /** Nobody is signed in, but somebody is in the login that was not chosen. */
  other: Account | null;
  /** Other profiles in use there that have the same one: settings and history are the same, too. */
  shared: Array<{ id: string; name: string }>;
}

export interface LoginsThereOptions {
  logins: Logins;
  profiles: Profiles;
  kinds(): Array<Entry<AgentKind>>;
  /** The main one of a profile. */
  loginOf(feature: string, profile: string): LoginOf;
  /** Whether the agents of this feature can keep logins apart. */
  has(feature: string): boolean;
}

const ASKED_WITHIN_MS = 10_000;

export class LoginsThere {
  constructor(private readonly options: LoginsThereOptions) {}

  /** The same with another login. Its folder is made only when it is asked for. */
  private as(login: LoginOf, { kind, at }: Login): LoginOf {
    const { logins } = this.options;
    return { settings: { ...login.settings, login: kind, path: '' }, get folder() { return logins.folderOf({ kind, at }); } };
  }

  private accountIn = ({ value }: Entry<AgentKind>, login: LoginOf): Promise<Account | null> =>
    within(ASKED_WITHIN_MS, Promise.resolve().then(() => value.account?.(login) ?? null)).catch(() => null);

  /**
   * Before there was a choice, an added profile had a login of its own here, too. Where there is one, or something was said with it, it stays; an
   * agent that has only been started leaves files as well, and these do not count. If nobody can say, it stays as it was.
   */
  async settle(): Promise<void> {
    const { logins, profiles, loginOf } = this.options;
    await Promise.all(logins.takeDoubts().map(async ({ profile, feature }) => {
      const kind = this.options.kinds().find((k) => k.feature === feature);
      if (!kind) return;
      const own = loginOf(feature, profile);
      const said = await within(ASKED_WITHIN_MS, Promise.resolve().then(() => kind.value.sessions?.list(own) ?? [])).catch(() => null);
      const isUsed = said === null || said.length > 0 || (await this.accountIn(kind, own))?.signedIn !== false;
      if (!isUsed && profiles.has(profile)) logins.withdraw(profile, feature);
    }));
  }

  /** `inUse`: the profiles that somebody has here. The first one is always there, also when nobody works in it. */
  async look(kind: Entry<AgentKind>, profile: string, inUse: ReadonlySet<string>): Promise<LoginThere> {
    const { logins, profiles, loginOf, has } = this.options;
    const { feature } = kind;
    const main = has(feature) ? logins.of(profile, feature) : null;
    const login = loginOf(feature, profile);
    const account = await this.accountIn(kind, login);
    let other: Account | null = null;
    if (main && main.kind !== 'folder' && account?.signedIn === false) {
      const next = logins.choiceOf(profiles.get(profile), feature, main.kind === 'own' ? 'computer' : 'own');
      if (next.kind === 'computer' || logins.hasFiles(next)) other = await this.accountIn(kind, this.as(login, next));
    }
    const shared = profiles.list.get().filter((p) => p.id !== profile && inUse.has(p.id) && (!main || logins.mainOf(p.id, feature) === main.id));
    return { login: main?.kind ?? null, account, other: other?.signedIn ? other : null, shared: shared.map(({ id, name }) => ({ id, name })) };
  }

  /** For whatever begins now. Chats that have begun keep theirs. */
  choose({ feature, value }: Entry<AgentKind>, profile: string, choice: LoginChoice): void {
    const { logins, profiles, has } = this.options;
    if (!has(feature)) throw new Error(`${value.title} has one login for everybody on this computer`);
    if (logins.of(profile, feature).kind !== choice) logins.take(profile, logins.choiceOf(profiles.get(profile), feature, choice));
  }
}
