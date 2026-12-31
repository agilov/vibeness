import { execFile } from 'node:child_process';
import { feature } from '@vibeness/sdk';

export interface Shown {
  title: string;
  text: string;
  /** Its name in the system, or null for none. */
  sound: string | null;
}
type Kind = 'done' | 'asks' | 'failed';
const SAYS: Record<Kind, string> = { done: 'The answer is done', asks: 'The agent waits for your answer', failed: 'The answer has failed' };
/** Another window may have the chat in view, and says so within this time. */
const WAIT_MS = 400;
/** Every window tells of the same thing. */
const SAME_MS = 3_000;

export default feature((v) => {
  /** `show`: a window that can do it itself is told what to show. */
  const waiting = new Map<string, { timer: ReturnType<typeof setTimeout>; show?(what: Shown | null): void }>();
  const told = new Map<string, number>();
  v.onStop(() => waiting.forEach(({ timer, show }) => (clearTimeout(timer), show?.(null))));

  const show = ({ title, text, sound }: Shown) => {
    // What it says is an argument and not a part of the script, whatever is in it: behind `--`, nothing is an option.
    const [command, args] =
      process.platform === 'darwin'
        ? ['osascript', ['-e', 'on run argv', '-e', `display notification (item 2 of argv) with title (item 1 of argv)${sound === null ? '' : ' sound name (item 3 of argv)'}`, '-e', 'end run', '--', title, text, ...(sound === null ? [] : [sound])]]
        : ['notify-send', ['--app-name=Vibeness', '--', title, text]];
    // Without one, there is nobody to tell.
    if (process.platform !== 'win32') execFile(command as string, args as string[], { timeout: 5_000 }, () => {});
  };

  const owner = (kind: string) => {
    if (kind !== 'owner') throw new Error('Only in the window of the owner');
  };
  /** `canShow`: this window belongs to the application, whose notifications lead back to the chat. It gets what it is to show, or null. */
  v.action('tell', ({ chat, title, kind, canShow }: { chat: string; title: string; kind: Kind; canShow?: boolean }, client): Promise<Shown | null> | null => {
    owner(client.kind);
    if (!Object.hasOwn(SAYS, kind) || v.settings().get()[kind === 'asks' ? 'asks' : 'done'] === false) return null;
    const key = `${chat} ${kind}`;
    if (Date.now() - (told.get(key) ?? 0) < SAME_MS) return null;
    let entry = waiting.get(key);
    if (!entry) {
      const timer = setTimeout(() => {
        const { show: byWindow } = waiting.get(key)!;
        waiting.delete(key);
        told.set(key, Date.now());
        const sound = String(v.settings().get().sound ?? 'none');
        const what = { title: String(title).slice(0, 120), text: SAYS[kind], sound: /^[A-Z][a-z]+$/.test(sound) ? sound : null };
        (byWindow ?? show)(what);
      }, WAIT_MS);
      waiting.set(key, (entry = { timer }));
    }
    if (!canShow || entry.show) return null;
    return new Promise((resolve) => (entry.show = resolve));
  });
  /** The window could not do it after all. */
  v.action('instead', ({ title, text, sound }: Shown, client) => {
    owner(client.kind);
    show({ title: String(title), text: String(text), sound: sound === null ? null : String(sound) });
  });
  v.action('seen', ({ chat, kind }: { chat: string; kind: Kind }, client) => {
    owner(client.kind);
    const key = `${chat} ${kind}`;
    const entry = waiting.get(key);
    clearTimeout(entry?.timer);
    entry?.show?.(null);
    waiting.delete(key);
    told.set(key, Date.now());
  });
});
