import { Globe, Square } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AboveComposer, cell, ChatSection, derived, feature, hostOf, IconButton, LocalServers, ShowAddress, useLive, usePane, type Chat } from '@vibeness/sdk/window/internal';
import type { Running } from './types.ts';
import './running.css';

const AGAIN_MS = 3_000;
const timeOf = (seconds: number) => (seconds < 60 ? `${seconds} s` : seconds < 3_600 ? `${Math.floor(seconds / 60)} min` : `${Math.floor(seconds / 3_600)} h ${Math.floor((seconds % 3_600) / 60)} min`);

export default feature((v) => {
  /** Of the chats on screen. */
  const running = cell<Record<string, Running[]>>({});
  const onScreen = () => v.app.panes.all.get().flatMap((p) => p.chat.get() ?? []);
  const stopping = cell<number[]>([]);
  /** A browser has only a few connections, and a message must not wait behind questions that a busy computer answers late. */
  let going: Promise<void> | null = null;
  let again = false;
  const look = (): Promise<void> => {
    if (going) {
      again = true;
      return going;
    }
    going = ask().finally(() => {
      going = null;
      if (!again) return;
      again = false;
      return look();
    });
    return going;
  };
  const ask = async () => {
    if (document.hidden) return;
    const found: Record<string, Running[]> = {};
    for (const chat of onScreen()) found[chat] = (await v.call<Running[]>('list', { chat }).catch(() => null)) ?? running.get()[chat] ?? [];
    const now = onScreen();
    const next = Object.fromEntries(Object.entries(found).filter(([chat]) => now.includes(chat)));
    if (JSON.stringify(running.get()) !== JSON.stringify(next)) running.set(next);
  };
  v.onStop(v.app.panes.all.subscribe(() => void look()));
  const timer = setInterval(() => going ?? void look(), AGAIN_MS);
  v.onStop(() => clearInterval(timer));
  void look();

  const problem = cell<string | null>(null);
  const stop = async (chat: string, pid: number) => {
    stopping.set([...stopping.get(), pid]);
    problem.set(null);
    await v.call('stop', { chat, pid }).catch((e: Error) => problem.set(e.message));
    await look();
    stopping.set(stopping.get().filter((p) => p !== pid));
  };
  const addressOf = (port: number) => `http://localhost:${port}`;
  const show = (url: string) => {
    const inside = v.read(ShowAddress).get()?.value;
    if (inside) inside(url);
    else window.open(url, '_blank', 'noopener');
  };

  /** Only at this computer: that of another one means something else here. */
  const Address = ({ port }: { port: number }) => {
    const mayOpen = useLive(usePane(v).here) === null;
    return mayOpen ? <button type="button" className="run-address" title={`Show ${addressOf(port)}`} onClick={() => show(addressOf(port))}><Globe size={12} />localhost:{port}</button> : <code>:{port}</code>;
  };
  const Stop = ({ chat, of }: { chat: string; of: Running }) => {
    const isStopping = useLive(stopping).includes(of.pid);
    return <IconButton icon={Square} label={isStopping ? 'It is being stopped' : `Stop ${of.command.slice(0, 80)}`} disabled={isStopping} onClick={() => void stop(chat, of.pid)} />;
  };
  const useRunning = (chat: string) => useLive(running)[chat] ?? [];

  function Output({ chat, pid }: { chat: string; pid: number }) {
    const [text, setText] = useState<string | null | undefined>(undefined);
    useEffect(() => {
      const ask = () => void v.call<string | null>('output', { chat, pid }).then(setText, () => {});
      ask();
      const again = setInterval(ask, 2_000);
      return () => clearInterval(again);
    }, [chat, pid]);
    if (text === undefined) return null;
    // Colours of a terminal are not for here.
    return <pre data-quote>{text === null ? 'What it says goes to its agent, and is in the chat.' : text.replace(/\u001b\[[\d;?]*[A-Za-z]/g, '') || 'It has said nothing yet.'}</pre>;
  }

  function Section({ chat }: { chat: Chat }) {
    const all = useRunning(chat.id);
    const error = useLive(problem);
    if (all.length === 0) return null;
    return (
      <section className="run-section" aria-label="Running">
        <h4>Running</h4>
        {error && <p role="alert">{error}</p>}
        <ul>
          {all.map((one) => (
            <li key={one.pid}>
              <details>
                <summary title={one.command}><span>{one.command}</span><small>{timeOf(one.seconds)}</small></summary>
                <Output chat={chat.id} pid={one.pid} />
              </details>
              {one.ports.map((port) => <Address key={port} port={port} />)}
              <Stop chat={chat.id} of={one} />
            </li>
          ))}
        </ul>
      </section>
    );
  }

  /** What stays behind an answer is easily forgotten. */
  function Line({ chat }: { chat: Chat | null }) {
    const all = useRunning(chat?.id ?? '');
    const works = Boolean(chat?.run?.working);
    // While the agent works, its own lines say what it runs.
    if (!chat || all.length === 0 || (works && !all.some((r) => r.ports.length > 0))) return null;
    const open = () => v.app.panel.set('vibeness--files.panel');
    return (
      <div className="run-line" role="group" aria-label="Running commands">
        <button type="button" className="run-names" title={all.map((r) => r.command).join('\n')} onClick={open}><i /><span>{all.length === 1 ? all[0]!.command : `${all.length} commands are running`}</span></button>
        {[...new Set(all.flatMap((r) => r.ports))].slice(0, 3).map((port) => <Address key={port} port={port} />)}
        {all.length === 1 && <Stop chat={chat.id} of={all[0]!} />}
      </div>
    );
  }

  v.add(ChatSection, Section, { order: -10 });
  v.add(AboveComposer, Line, { order: 4 });
  v.add(LocalServers, derived(() => Object.entries(running.get()).flatMap(([chat, all]) => (hostOf(chat) !== null ? [] : all.flatMap((r) => r.ports.map((port) => ({ chat, url: addressOf(port), title: r.command })))))));
});
