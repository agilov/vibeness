import { Button, Switch } from '@vibeness/ui';
import { Blocks, Check } from 'lucide-react';
import { useState } from 'react';
import { hostOf, useLive, type Chat, type FeatureInfo, type Message, type WindowApi } from '@vibeness/sdk/window/internal';

/** They change nothing. */
const LOOKS = ['read', 'search', 'think', 'fetch', 'switch_mode'];
/** A folder of features, and the one in it. Both ways of writing a path, also as it stands in JSON, and in the middle of a command. */
const IN_FOLDER = /(?:user-features|\.vibeness[\\/]+features)[\\/]+([a-z0-9][\w-]*)/g;

/** The features that the agent has worked on in this message, by what its calls name. */
export function madeIn({ role, parts }: Message): string[] {
  if (role !== 'agent') return [];
  const calls = parts.filter((p) => p.type === 'tool' && p.status !== 'failed' && !LOOKS.includes(p.kind ?? ''));
  return [...new Set(calls.flatMap((c) => (c.type === 'tool' ? [...`${c.title} ${JSON.stringify(c.input ?? '')} ${(c.diffs ?? []).map((d) => d.path).join(' ')}`.matchAll(IN_FOLDER)].map((m) => m[1]!) : [])))];
}

/**
 * Below the answer in which an agent has made or changed a feature: what it is, and the button that turns it on. It comes by itself, so nobody
 * depends on the agent to say where to go. Only the last answer about a feature has it.
 */
export const madeCards = (v: WindowApi) => {
  function Made({ chat, f, error }: { chat: string; f: FeatureInfo; error: string | null }) {
    const [refused, setRefused] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const attempt = (work: Promise<unknown>) => {
      setBusy(true);
      setRefused(null);
      void work.catch((e: Error) => setRefused(e.message)).finally(() => setBusy(false));
    };
    const act = (name: string, args: object) => attempt(v.base.call(`features.${name}`, { id: f.id, ...args }));
    const wrong = f.needs === 'broken' || error !== null;
    const waits = f.needs === 'new' || f.needs === 'changed';
    const isOn = f.on && !waits && !wrong;
    const look = () => v.app.page.set('manager.page');
    return (
      <section className="mgr-made" data-waits={waits} aria-label={`Feature ${f.name}`}>
        <span className="mgr-made-mark" aria-hidden="true">{isOn ? <Check size={16} /> : <Blocks size={16} />}</span>
        <div>
          <header>
            <strong>{f.name}</strong>
            <span>{f.needs === 'broken' && f.hash ? 'The change does not build; the version before still runs' : wrong ? 'Does not work yet' : f.needs === 'new' ? 'New feature' : f.needs === 'changed' ? 'Changed; the version before still runs' : isOn ? 'Is on' : 'Is off'}</span>
          </header>
          {f.description && <p>{f.description}</p>}
          {wrong && <pre role="alert">{error ?? 'It does not build.'}</pre>}
          {waits && !wrong && <small>It can do whatever you can: read your files, run programs, use your logins.</small>}
          {refused && <p role="alert">{refused}</p>}
        </div>
        <footer>
          {waits && !wrong && f.offered && <Button size="sm" variant="primary" disabled={busy} onClick={() => act('accept', { origin: f.origin, hash: f.offered })}>{f.needs === 'new' ? 'Turn on' : 'Use the change'}</Button>}
          {wrong && <Button size="sm" variant="outline" disabled={busy} onClick={() => attempt(v.base.call('chats.send', { chat, text: `The feature ${f.id} does not work, fix it:\n\`\`\`\n${(error ?? 'It does not build.').slice(0, 1_200)}\n\`\`\``, chips: [] }))}>Fix it</Button>}
          {(waits || wrong) && <Button size="sm" variant="ghost" onClick={look}>Look closer</Button>}
          {!waits && !wrong && !f.required && <Switch aria-label={f.name} checked={f.on} disabled={busy} onCheckedChange={(on) => act('set', { on })} />}
        </footer>
      </section>
    );
  }

  return function MadeCards({ chat, message }: { chat: Chat; message: Message }) {
    const all = useLive(v.base.features);
    const failed = useLive(v.base.failed);
    const isOwner = useLive(v.client).kind === 'owner';
    // On a host it is another computer that has the files, and in a chat of a page others may have asked for it.
    if (!isOwner || message.doneAt === undefined || hostOf(chat.id) !== null || chat.from) return null;
    const ids = madeIn(message).filter((id) => all.some((f) => f.id === id && f.origin !== 'release'));
    if (ids.length === 0) return null;
    const later = new Set(chat.messages.slice(chat.messages.indexOf(message) + 1).flatMap(madeIn));
    return <>{ids.filter((id) => !later.has(id)).map((id) => { const f = all.find((one) => one.id === id)!; return <Made key={id} chat={chat.id} f={f} error={f.error ?? failed[id] ?? null} />; })}</>;
  };
};
