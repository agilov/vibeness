import { execFile } from 'node:child_process';
import { feature } from '@vibeness/sdk';

type Kind = 'done' | 'asks' | 'failed';
const SAYS: Record<Kind, string> = { done: 'The answer is done', asks: 'The agent waits for your answer', failed: 'The answer has failed' };
/** Another window may have the chat in view, and says so within this time. */
const WAIT_MS = 400;
/** Every window tells of the same thing. */
const SAME_MS = 3_000;

export default feature((v) => {
  const waiting = new Map<string, ReturnType<typeof setTimeout>>();
  const told = new Map<string, number>();
  v.onStop(() => waiting.forEach((timer) => clearTimeout(timer)));

  const show = (title: string, text: string) => {
    const sound = String(v.settings().get().sound ?? 'none');
    const isQuiet = !/^[A-Z][a-z]+$/.test(sound);
    // What it says is an argument and not a part of the script, whatever is in it: behind `--`, nothing is an option.
    const [command, args] =
      process.platform === 'darwin'
        ? ['osascript', ['-e', 'on run argv', '-e', `display notification (item 2 of argv) with title (item 1 of argv)${isQuiet ? '' : ' sound name (item 3 of argv)'}`, '-e', 'end run', '--', title, text, ...(isQuiet ? [] : [sound])]]
        : ['notify-send', ['--app-name=Vibeness', '--', title, text]];
    // Without one, there is nobody to tell.
    if (process.platform !== 'win32') execFile(command as string, args as string[], { timeout: 5_000 }, () => {});
  };

  const owner = (kind: string) => {
    if (kind !== 'owner') throw new Error('Only in the window of the owner');
  };
  v.action('tell', ({ chat, title, kind }: { chat: string; title: string; kind: Kind }, client) => {
    owner(client.kind);
    if (!Object.hasOwn(SAYS, kind) || v.settings().get()[kind === 'asks' ? 'asks' : 'done'] === false) return;
    const key = `${chat} ${kind}`;
    if (waiting.has(key) || Date.now() - (told.get(key) ?? 0) < SAME_MS) return;
    waiting.set(key, setTimeout(() => {
      waiting.delete(key);
      told.set(key, Date.now());
      show(String(title).slice(0, 120), SAYS[kind]);
    }, WAIT_MS));
  });
  v.action('seen', ({ chat, kind }: { chat: string; kind: Kind }, client) => {
    owner(client.kind);
    const key = `${chat} ${kind}`;
    clearTimeout(waiting.get(key));
    waiting.delete(key);
    told.set(key, Date.now());
  });
});
