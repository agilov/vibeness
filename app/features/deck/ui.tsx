import { Button } from '@vibeness/ui';
import { Plus, Wrench, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AboveComposer, CALLED, Card, cell, CHIP, ComposerCommand, ComposerMenu, ComposerPlace, derived, feature, Log, useLive, usePopover, type Called, type Entry, type FeatureInfo, type NewChip, type ToPanel } from '@vibeness/sdk/window/internal';
import { OverPanel } from '@vibeness/sdk/window/preview';
import { GUIDE, OLD } from './guide.ts';
import { Tile, Trial, Wrong, type Place } from './tile.tsx';
import type { Look } from './types.ts';
import './deck.css';

type CardEntry = Entry<Parameters<typeof Card.combine>[0][number]['value']>;
interface Item {
  id: string;
  title: string;
  about?: string;
  /** Without one, it does not work or has nothing to show here. With one, only its half in the dev server may have failed. */
  card: CardEntry | null;
  /** Of the project. */
  own: FeatureInfo | null;
  error: string | null;
}

export default feature((v) => {
  const NO_LOOK: Look = { order: [], places: {} };
  const look = v.live<Look>('look');
  const cards = v.read(Card);

  /** Every card, and tools of the project that have none because something is wrong with them. */
  const items = derived((): Item[] => {
    const infos = v.base.features.get();
    const own = new Map(infos.filter((f) => f.origin === 'project').map((f) => [f.id, f]));
    const failed = v.base.failed.get();
    const all: Item[] = [...cards.get().values()].map((card) => ({ id: card.key, title: card.value.title, about: card.value.about ?? own.get(card.feature)?.description, card, own: own.get(card.feature) ?? null, error: own.get(card.feature)?.error ?? null }));
    const shown = new Set(all.map((i) => i.card!.feature));
    for (const info of own.values()) if (!shown.has(info.id)) all.push({ id: info.id, title: info.name, about: info.description, card: null, own: info, error: info.error ?? failed[info.id] ?? null });
    const { order } = look.get() ?? NO_LOOK;
    const at = (item: Item) => (order.includes(item.id) ? order.indexOf(item.id) : order.length + (item.own ? 0 : 1));
    return all.sort((a, b) => at(a) - at(b));
  });
  const placeOf = (card: CardEntry): Place => (look.get() ?? NO_LOOK).places[card.key] ?? card.value.place ?? 'none';
  const placed = (place: Place) => derived(() => [...cards.get().values()].filter((card) => placeOf(card) === place));

  /** Whether the deck is open, and at which tool. */
  const open = v.kept<{ at?: string } | null>('open', null, { own: true });
  /** A tool that has come while the panel was open. */
  const fresh = cell<Item | null>(null);
  const problem = cell<string | null>(null);
  /** Deleted a moment ago, and how to get it back. */
  const gone = cell<{ title: string; name: string } | null>(null);
  const attempt = (work: Promise<unknown>) => {
    problem.set(null);
    void work.catch((error: Error) => problem.set(error.message));
  };

  const write = (text: string, chip: NewChip) => {
    const now = v.app.draft.get();
    const before = now.text.trim() ? `${now.text.trimEnd()} ` : now.chips.length > 0 ? now.text : '';
    open.set(null);
    v.app.draft.set({ text: `${before}${CHIP} ${text}`, chips: [...now.chips, chip] });
  };
  const make = () => write('Make a tool for this project: ', { kind: 'note', name: 'New tool', text: GUIDE });
  const convert = (files: string[]) =>
    write(`Convert the ${files.length === 1 ? 'tool' : 'tools'} of the old format to the new one: ${files.map((f) => f.split('/').slice(-2).join('/')).join(', ')}. What is local stays local, what is shared stays shared. Delete the old files when the new ones work.`, { kind: 'note', name: 'How to convert tools', text: `They are in .vibeness/devtools.\n\n${GUIDE}\n\n${OLD}` });
  const filesOf = (info: FeatureInfo): NewChip => ({ kind: 'path', path: info.at!, folder: true });
  const edit = (info: FeatureInfo) => write('Change this tool: ', filesOf(info));
  const fix = (info: FeatureInfo, error: string) => write(`This tool fails, fix it:\n\`\`\`\n${error.slice(0, 1_200)}\n\`\`\``, filesOf(info));

  const listen = <E extends Event>(name: string, on: (event: E) => void) => {
    window.addEventListener(name, on as (event: Event) => void);
    v.onStop(() => window.removeEventListener(name, on as (event: Event) => void));
  };
  listen<MessageEvent>('message', ({ origin, source, data }) => {
    const message = data?.vibeness as ToPanel | undefined;
    if (origin !== location.origin || source !== window.parent || source === window || !message || !('key' in message)) return;
    open.set(message.key === 'tools' && !open.get() ? {} : null);
  });

  /** The last action of a tool that has failed, until it works or there is another version of the tool. */
  const failures = cell<Record<string, { action: string; error: string; hash: string | null }>>({});
  const forget = (id: string) => {
    const { [id]: _, ...rest } = failures.get();
    failures.set(rest);
  };

  // The agent can read what tools did: what they tell, and every action of their half in the dev server.
  v.add(Log, (entry) => void v.call('log', entry).catch(() => {}));
  listen<CustomEvent<Called>>(CALLED, ({ detail: { feature: id, action, args, result, error } }) => {
    const own = v.base.features.get().find((f) => f.id === id && f.origin === 'project');
    if (!own) return;
    if (error !== undefined) failures.set({ ...failures.get(), [id]: { action, error, hash: own.hash } });
    else if (failures.get()[id]?.action === action) forget(id);
    void v.call('log', { feature: id, what: action, detail: { args, result }, error }).catch(() => {});
  });

  // Those that are there at the beginning are not new.
  // Of this tab, also after loading the page again: a tool may have come just then.
  const seen = v.kept<string[] | null>('known', null, { own: true });
  let known: Set<string> | null = seen.get() && new Set(seen.get());
  let timer: ReturnType<typeof setTimeout> | undefined;
  const lookForNew = () => {
    // What the core knows, the window has yet to load. So only what works is announced.
    const working = items.get().filter((i) => i.own && i.card && !i.error);
    if (!known) {
      if (v.connected.get()) known = new Set([...v.base.features.get().filter((f) => f.origin === 'project' && !f.error).map((f) => f.id), ...working.map((i) => i.own!.id)]);
      if (known) seen.set([...known]);
      return;
    }
    const next = working.find((i) => !known!.has(i.own!.id));
    const count = known.size;
    for (const i of working) known.add(i.own!.id);
    if (known.size > count) seen.set([...known]);
    if (!next) return;
    clearTimeout(timer);
    fresh.set(next);
    timer = setTimeout(() => fresh.set(null), 12_000);
  };
  lookForNew();
  for (const source of [items, v.connected]) v.onStop(source.subscribe(lookForNew));
  v.onStop(() => clearTimeout(timer));

  // The + menu has the cards that the user wants there.
  const inMenu = placed('menu');
  let shown: Array<() => void> = [];
  const fillMenu = () => {
    for (const remove of shown) remove();
    shown = inMenu.get().map(({ key, value: { title, short, icon = Wrench, run } }, nth) => v.add(ComposerMenu, { title: short ?? title, icon, run: run ?? (() => open.set({ at: key })) }, { name: `tool-${nth}`, order: 5 }));
  };
  fillMenu();
  v.onStop(inMenu.subscribe(fillMenu));
  v.add(ComposerCommand, { about: 'Make or change a tool of this project', hint: 'a button that fills the cart' }, { name: 'vibe' });
  v.add(ComposerMenu, { title: 'New tool', icon: Wrench, run: make }, { name: 'new', order: 10 });

  /** The card itself, wherever it is. */
  function Shown({ card }: { card: CardEntry }) {
    const info = useLive(v.base.features).find((f) => f.id === card.feature);
    const own = info?.origin === 'project' ? info : null;
    const [error, setError] = useState('');
    const failed = useLive(failures)[card.feature];
    const { render: View } = card.value;
    return (
      <Trial version={info?.hash ?? null} onFailed={(text) => { setError(text); void v.call('trouble', { feature: card.feature, error: text }).catch(() => {}); }} onFix={own ? () => fix(own, error) : undefined}>
        <View />
        {own && failed?.hash === own.hash && <div className="deck-failed"><Wrong error={`${failed.action}: ${failed.error}`} onClose={() => forget(own.id)} onFix={() => fix(own, `The action "${failed.action}" of core.ts has failed: ${failed.error}`)} /></div>}
      </Trial>
    );
  }

  function Chip({ card }: { card: CardEntry }) {
    const { ref, isOpen, setOpen } = usePopover();
    const { title, short, icon: Icon, warns } = card.value;
    return (
      <div className="deck-pop" ref={ref}>
        <button type="button" className="deck-chip" data-warns={warns} title={title} aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}>{Icon && <Icon size={12} />}<span>{short ?? title}</span></button>
        {isOpen && <div className="deck-card" role="dialog" aria-label={title}><Shown card={card} /></div>}
      </div>
    );
  }

  function Buttons() {
    const all = useLive(items);
    const chips = useLive(useState(() => placed('chip'))[0]);
    const now = useLive(open);
    const news = useLive(fresh);
    const broken = all.some((i) => i.error);
    return (
      <div className="deck-buttons">
        <button type="button" className="deck-chip" data-fresh={news !== null} aria-expanded={now !== null} title={broken ? 'A tool does not work' : 'Tools of this project'} onClick={() => open.set(now ? null : {})}>
          <Wrench size={12} /><span>Tools</span>{all.length > 0 && <small data-broken={broken}>{all.length}</small>}
        </button>
        {chips.map((card) => <Chip key={card.key} card={card} />)}
      </div>
    );
  }
  v.add(ComposerPlace, Buttons, { order: -10 });

  // Whoever has opened the deck has seen it.
  v.onStop(open.subscribe(() => open.get() && fresh.set(null)));
  function News() {
    const news = useLive(fresh);
    return news && (
      <div className="deck-news" role="status">
        <Wrench size={13} /><span>New tool: <b>{news.title}</b></span>
        <Button size="sm" variant="ghost" onClick={() => open.set({ at: news.id })}>Show it</Button>
      </div>
    );
  }
  v.add(AboveComposer, News, { order: -20 });

  function Above() {
    const all = useLive(useState(() => placed('above'))[0]);
    return all.length > 0 && <div className="deck-above">{all.map((card) => <section key={card.key} aria-label={card.value.title}><small>{card.value.short ?? card.value.title}</small><div><Shown card={card} /></div></section>)}</div>;
  }
  v.add(AboveComposer, Above, { order: -10 });

  function Deck() {
    const now = useLive(open);
    return now && <Sheet at={now.at} />;
  }
  function Sheet({ at }: { at?: string }) {
    const all = useLive(items);
    useLive(look);
    const wrong = useLive(problem);
    const was = useLive(gone);
    const [from, setFrom] = useState<string | null>(null);
    const [over, setOver] = useState<string | null>(null);
    const [sure, setSure] = useState<Item | null>(null);
    const [old, setOld] = useState<string[]>([]);
    useEffect(() => void v.call<string[]>('old').then(setOld, () => {}), [all]);
    const close = () => open.set(null);
    useEffect(() => {
      const onKey = (e: KeyboardEvent) => {
        // A menu in here closes first.
        if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('.deck [role=menu]')) return;
        e.preventDefault();
        if (sure) setSure(null);
        else close();
      };
      window.addEventListener('keydown', onKey, true);
      return () => window.removeEventListener('keydown', onKey, true);
    }, [sure]);
    const put = (id: string, to: number) => {
      const ids = all.map((i) => i.id).filter((i) => i !== id);
      ids.splice(to, 0, id);
      attempt(v.call('arrange', { order: ids }));
    };
    const drop = (to: string) => {
      if (from && from !== to) put(from, all.findIndex((i) => i.id === to));
      setFrom(null);
      setOver(null);
    };
    const share = ({ id, at: place }: FeatureInfo) => attempt(v.base.call('project.place', { id, at: place!.startsWith('.vibeness/features/') ? 'local' : 'shared' }));
    const remove = ({ own, title }: Item) => {
      setSure(null);
      attempt(v.base.call<string>('project.remove', { id: own!.id }).then((name) => gone.set({ title, name })));
    };
    const undo = ({ name }: { name: string }) => {
      gone.set(null);
      attempt(v.base.call('project.restore', { name }));
    };
    return (
      <div className="deck-back" onClick={(e) => e.target === e.currentTarget && close()}>
        <div className="deck" role="dialog" aria-label="Tools">
          <header>
            <Wrench size={14} /><h2>Tools</h2><small>{all.length || ''}</small>
            <Button size="sm" variant="outline" onClick={make}><Plus size={13} /> New tool</Button>
            <button type="button" className="deck-icon" aria-label="Close the tools" title="Close (Esc)" onClick={close}><X size={14} /></button>
          </header>
          {wrong && <p className="deck-note" role="alert">{wrong}</p>}
          {was && <p className="deck-note" role="status"><span>Deleted “{was.title}”</span><Button size="sm" variant="ghost" onClick={() => undo(was)}>Undo</Button></p>}
          {old.length > 0 && <p className="deck-note deck-old" role="note"><span>{old.length === 1 ? '1 tool is' : `${old.length} tools are`} in the old format and {old.length === 1 ? 'does' : 'do'} not run any more. The files are still in .vibeness/devtools.</span><Button size="sm" variant="outline" onClick={() => convert(old)}>Convert</Button></p>}
          <div className="deck-list">
            {all.map((item, i) => (
              <Tile
                key={item.id} id={item.id} title={item.title} about={item.about} own={item.own} isFresh={at === item.id}
                place={item.card ? placeOf(item.card) : null}
                drag={{ from, over, onFrom: (id) => { setFrom(id); if (id === null) setOver(null); }, onOver: setOver, onDrop: drop }}
                onPin={(place) => attempt(v.call('pin', { card: item.id, place }))}
                onMove={{ up: i > 0 ? () => put(item.id, i - 1) : null, down: i < all.length - 1 ? () => put(item.id, i + 1) : null }}
                onEdit={() => edit(item.own!)} onShare={() => share(item.own!)} onDelete={() => setSure(item)}
              >
                {item.error && <Wrong error={item.error} onFix={() => fix(item.own!, item.error!)} />}
                {item.card ? <Shown card={item.card} /> : !item.error && <p className="deck-nothing">It works, and has nothing to show here.</p>}
              </Tile>
            ))}
            {!all.some((i) => i.own) && (
              <button type="button" className="deck-first" onClick={make}>
                <b>Make a tool for this project</b>
                <span>Switch the theme or the signed-in user, fill in test data, look at a state. Say what you need, and the agent writes it.</span>
              </button>
            )}
          </div>
          {sure && (
            <div className="deck-sure" role="alertdialog" aria-label={`Delete ${sure.title}?`}>
              <p>Delete “{sure.title}”? {sure.own!.at} goes to .vibeness/local/removed.</p>
              <Button size="sm" variant="ghost" onClick={() => setSure(null)}>Keep</Button>
              <Button size="sm" variant="destructive" autoFocus onClick={() => remove(sure)}>Delete</Button>
            </div>
          )}
        </div>
      </div>
    );
  }
  v.add(OverPanel, Deck);
});
