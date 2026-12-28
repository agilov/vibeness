/**
 * In the page itself: the panel in its frame, and the hands of the agent. No React and no key; it talks to nobody but the
 * panel (`messages.ts`). It lives beside the body, so it stays when the page crashes.
 */
import type { ToPage } from './messages.ts';
import { listen } from './page/console.ts';
import { hear, openLayer } from './page/layer.ts';
import { pick } from './page/picker.ts';
import { chooseArea, take } from './page/picture.ts';
import { openShell, type Shell } from './page/shell.ts';
import { runTool } from './page/tools.ts';

let shell: Shell | null = null;

function start(src: string): void {
  const shell = open(src);
  const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
  const room = () => ({ ...shell.room(), top: 0, height: innerHeight });

  // ── What this tab is ──

  let told = '';
  const tellTab = (isAsked = false) => {
    const tab = { url: location.href, title: document.title, visible: document.visibilityState === 'visible', born: performance.timeOrigin };
    if (!isAsked && told === JSON.stringify(tab)) return;
    told = JSON.stringify(tab);
    shell.tell({ tab });
  };
  hear('visibilitychange' as 'focus', () => tellTab());
  // Nothing tells of `pushState` or of another title in every browser.
  setInterval(() => tellTab(), 1_000);

  // ── What the panel wants ──

  /** Picking or choosing an area: one at a time. */
  let end = () => {};
  const inPage = (begin: (done: () => void) => () => void) => {
    end();
    const back = shell.aside();
    end = begin(() => {
      end = () => {};
      back();
    });
  };
  const takePicture = (name: string, box = room()) =>
    take(box, 'image/jpeg').then(({ type, data }) => shell.tell({ taken: { name, type, data } }), (error) => shell.tell({ taken: { error: messageOf(error) } }));

  /** The core asks a second time when its connection was lost. */
  const heard = new Set<string>();
  const run = async ({ id, tool, args }: Extract<ToPage, { run: unknown }>['run']) => {
    try {
      shell.tell({ ran: { id, result: await runTool(tool, tool === 'screenshot' ? { ...args, room: room() } : args) } });
    } catch (error) {
      shell.tell({ ran: { id, error: messageOf(error) } });
    }
  };

  hear('message', ({ origin, source, data }) => {
    if (origin !== location.origin || source !== shell.frame.contentWindow || !data?.vibeness) return;
    const message = data.vibeness as ToPage;
    if ('hello' in message) {
      shell.tellState();
      tellTab(true);
    } else if ('shell' in message) shell.command(message.shell);
    else if ('drag' in message) shell.drag();
    else if ('badge' in message) shell.badge(message.badge);
    else if ('pick' in message) {
      if (message.pick) inPage((done) => pick((picked) => (done(), picked && shell.tell({ picked }))));
      else end();
    } else if ('picture' in message) {
      if (message.picture === 'page') void takePicture('page-screenshot.jpg');
      else inPage((done) => chooseArea((box) => (done(), box && void takePicture('area-screenshot.jpg', box))));
    } else if ('run' in message && !heard.has(message.run.id)) {
      heard.add(message.run.id);
      void run(message.run);
    }
  });
}

function open(src: string): Shell {
  const made = (shell = openShell(src));
  openLayer({ onMoved: () => made.draw(), onBlocked: made.blocked });
  return made;
}

// A page in a frame of another one that has Vibeness, or the script twice in one page.
const already = Symbol.for('vibeness.page');
if (window === window.top && !(already in window)) {
  Object.defineProperty(window, already, { value: true });
  const src = (document.currentScript as HTMLScriptElement | null)?.dataset.panel ?? '/__vibeness/panel';
  const begin = () => {
    try {
      start(src);
    } catch (error) {
      // Never at the cost of the page.
      console.warn('Vibeness could not start in this page:', error);
    }
  };
  // The earlier it is in the page, the more it hears. The rest waits until there is a body.
  listen();
  hear('keydown', (e) => shell?.onKey(e), { capture: true });
  if (document.body) begin();
  else document.addEventListener('readystatechange', begin, { once: true });
}
