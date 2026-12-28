import { Button, Input, setProfileColor } from '@vibeness/ui';
import { Check, Pencil, Plus, UsersRound } from 'lucide-react';
import { useEffect, useState, type CSSProperties } from 'react';
import { cell, feature, useLive, usePopover, type Profile } from '@vibeness/sdk/window';
import { Page, Top } from '@features/desktop';
import './profiles.css';

const COLORS = ['#8b5cf6', '#38bdf8', '#34d399', '#f59e0b', '#f472b6', '#fb7185'];
const ICONS = ['🚀', '💼', '⚡', '🧪', '🎨', '🛠️', '🧠', '🌿'];
const PAGE = 'profiles.page';
const MAC = /^Mac/.test(navigator.platform);
const KEYS = MAC ? '⌥Tab' : 'Alt+`';

const Mark = ({ icon, color }: Pick<Profile, 'icon' | 'color'>) => (icon ? <span className="prof-emoji" aria-hidden="true">{icon}</span> : <i className="prof-dot" style={{ background: color }} />);

/** The base keeps the profiles; here they are switched and changed. Without this, a window stays in the one it is in. */
export default feature((v) => {
  /** The one on the page; null for a new one. */
  const edited = cell<string | null>(v.app.profile.get());
  const edit = (id: string | null) => {
    edited.set(id);
    v.app.page.set(PAGE);
  };

  const paint = () => {
    const own = v.base.profiles.get().find((p) => p.id === v.app.profile.get());
    if (own) setProfileColor(own.color);
  };
  paint();
  v.onStop(v.base.profiles.subscribe(paint));
  v.onStop(v.app.profile.subscribe(paint));

  const onKey = (e: KeyboardEvent) => {
    const all = v.base.profiles.get();
    // Alt+Tab belongs to the system elsewhere.
    if (!e.altKey || e.metaKey || e.ctrlKey || (MAC ? e.key !== 'Tab' : e.code !== 'Backquote') || all.length < 2) return;
    e.preventDefault();
    const at = all.findIndex((p) => p.id === v.app.profile.get());
    v.app.profile.set(all[(at + (e.shiftKey ? all.length - 1 : 1)) % all.length]!.id);
  };
  window.addEventListener('keydown', onKey, true);
  v.onStop(() => window.removeEventListener('keydown', onKey, true));

  function Switcher() {
    const all = useLive(v.base.profiles);
    const at = useLive(v.app.profile);
    const { ref, isOpen, setOpen, close } = usePopover();
    const own = all.find((p) => p.id === at);
    if (!own) return null;
    return (
      <div className="prof-menu" ref={ref}>
        <button type="button" className="prof-button" aria-label={`Profile: ${own.name}`} title={`${own.name} (${KEYS} goes on to the next)`} aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}><Mark {...own} /></button>
        {isOpen && (
          <div className="prof-popover" role="menu" aria-label="Profiles">
            <header><span>Profiles</span><kbd>{KEYS}</kbd></header>
            {all.map((p) => (
              <div key={p.id} className="prof-line" data-active={p.id === at}>
                <button type="button" role="menuitemradio" aria-checked={p.id === at} onClick={() => { close(); v.app.profile.set(p.id); }}>
                  <span className="prof-slot"><Mark {...p} /></span>
                  <span className="prof-name">{p.name}</span>
                </button>
                {p.id === at && <Check size={13} className="prof-check" />}
                <button type="button" role="menuitem" className="prof-edit" aria-label={`Edit ${p.name}`} title={`Edit ${p.name}`} onClick={() => { close(); edit(p.id); }}><Pencil size={12} /></button>
              </div>
            ))}
            <hr />
            <button type="button" role="menuitem" className="prof-create" onClick={() => { close(); edit(null); }}><span className="prof-slot"><Plus size={13} /></span> Create profile</button>
          </div>
        )}
      </div>
    );
  }

  function Editor({ p, count }: { p: Profile | null; count: number }) {
    const at = useLive(v.app.profile);
    const all = useLive(v.base.profiles);
    const usual = all.find((one) => one.id === at);
    const [draft, setDraft] = useState({ name: p?.name ?? '', color: p?.color ?? COLORS[count % COLORS.length]!, icon: p?.icon ?? '', folder: p?.folder ?? usual?.folder ?? '' });
    const [like, setLike] = useState(false);
    const [said, setSaid] = useState<{ error: boolean; text: string } | null>(null);
    /** What goes with it, before it is removed. */
    const [asks, setAsks] = useState<{ text: string; denied?: boolean } | null>(null);
    const patch = (some: Partial<typeof draft>) => { setDraft({ ...draft, ...some }); setSaid(null); };
    const failed = (e: Error) => setSaid({ error: true, text: e.message });
    const save = async () => {
      if (p) return v.base.call('profiles.change', { id: p.id, ...draft }).then(() => setSaid({ error: false, text: 'Saved' }));
      const id = await v.base.call<string>('profiles.add', { ...draft, like: like ? at : undefined });
      v.app.profile.set(id);
      edited.set(id);
    };
    const remove = (sure: boolean) =>
      void v.base.call<{ removed: boolean; reasons: string[]; denied?: boolean }>('profiles.remove', { id: p!.id, sure }).then(({ removed, reasons, denied }) => {
        if (removed) edited.set(v.app.profile.get());
        else setAsks({ text: reasons.join(' '), denied });
      }, failed);
    const isOwn = !COLORS.includes(draft.color.toLowerCase());
    return (
      <form className="prof-form" aria-label={p?.name ?? 'New profile'} onSubmit={(e) => { e.preventDefault(); void save().catch(failed); }}>
        <label className="prof-field">
          <span>Profile name</span>
          <Input autoFocus={!p} value={draft.name} placeholder="Work, Personal, Client…" onChange={(e) => patch({ name: e.target.value })} />
          <small>Chats, tasks and logins of a profile stay in it. Which login an agent uses is set in Features. Switch with <kbd>{KEYS}</kbd>.</small>
        </label>
        <div className="prof-field" role="group" aria-label="Colour">
          <span>Accent color</span>
          <div className="prof-colors">
            {COLORS.map((color) => <button key={color} type="button" className="prof-color" aria-label={`Color ${color}`} aria-pressed={draft.color.toLowerCase() === color} style={{ background: color }} onClick={() => patch({ color })} />)}
            <label className="prof-color prof-own" data-chosen={isOwn} title="A color of your own" style={isOwn ? ({ background: draft.color } as CSSProperties) : undefined}>
              <Plus size={12} />
              <input type="color" aria-label="A color of your own" value={draft.color} onChange={(e) => patch({ color: e.target.value })} />
            </label>
          </div>
        </div>
        <div className="prof-field" role="group" aria-label="Icon">
          <span>Icon (optional)</span>
          <div className="prof-icons">
            <button type="button" className="prof-icon" aria-label="Only the color" aria-pressed={!draft.icon} onClick={() => patch({ icon: '' })}><Mark icon="" color={draft.color} /></button>
            {ICONS.map((icon) => <button key={icon} type="button" className="prof-icon" aria-label={icon} aria-pressed={draft.icon === icon} onClick={() => patch({ icon })}>{icon}</button>)}
            <Input aria-label="Another emoji" placeholder="Emoji…" value={ICONS.includes(draft.icon) ? '' : draft.icon} onChange={(e) => patch({ icon: e.target.value })} />
          </div>
        </div>
        <label className="prof-field">
          <span>Default folder</span>
          <Input className="prof-folder" spellCheck={false} value={draft.folder} onChange={(e) => patch({ folder: e.target.value })} />
          <small>Where new chats start. Any chat can start in another folder.</small>
        </label>
        {!p && usual && (
          <label className="prof-like"><input type="checkbox" checked={like} onChange={(e) => setLike(e.target.checked)} /><span>With the settings of {usual.name}<small>Models and settings of features. Logins and secrets are never copied.</small></span></label>
        )}
        {asks ? (
          <footer role="alertdialog" aria-label={`Remove ${p?.name}`}>
            <p>{asks.text}</p>
            <Button type="button" variant="ghost" onClick={() => setAsks(null)}>{asks.denied ? 'OK' : 'Keep'}</Button>
            {!asks.denied && <Button type="button" variant="destructive" onClick={() => { setAsks(null); remove(true); }}>Remove</Button>}
          </footer>
        ) : (
          <footer>
            {p && all.length > 1 && p.id !== 'default' && <Button type="button" variant="ghost" onClick={() => remove(false)}>Remove…</Button>}
            {said && <p role={said.error ? 'alert' : 'status'}>{said.text}</p>}
            <Button type="submit" variant="primary" disabled={!draft.name.trim()}>{p ? 'Save' : 'Create'}</Button>
          </footer>
        )}
      </form>
    );
  }

  function View() {
    const all = useLive(v.base.profiles);
    const shared = useLive(v.base.agents).filter((a) => a.oneLogin && !a.missing);
    const now = useLive(edited);
    const chosen = all.find((p) => p.id === now) ?? null;
    // Lost in another window.
    useEffect(() => {
      if (now !== null && all.length > 0 && !chosen) edited.set(v.app.profile.get());
    }, [now, chosen, all]);
    return (
      <div className="prof">
        <h1>Profiles</h1>
        <div className="prof-list" role="group" aria-label="Profiles">
          {all.map((p) => <button key={p.id} type="button" aria-pressed={p.id === now} onClick={() => edited.set(p.id)}><Mark {...p} /> {p.name}</button>)}
          <button type="button" className="prof-add" aria-pressed={now === null} onClick={() => edited.set(null)}><Plus size={12} /> New profile</button>
        </div>
        {shared.length > 0 && <p>One login for all profiles: {shared.map((a) => a.title).join(', ')}.</p>}
        <Editor key={now ?? 'new'} p={chosen} count={all.length} />
      </div>
    );
  }
  v.add(Top, Switcher);
  v.add(Page, { title: 'Profiles', icon: UsersRound, render: View }, { name: 'page', order: 2 });
});
