import { BookText, Download, Plus, Upload, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Input, Textarea } from '@vibeness/ui';
import { AboveComposer, cell, CHIP, Command, ComposerCommand, ComposerMenu, feature, IconButton, Page, useLive } from '@vibeness/sdk/window';
import { fill, placesOf, slashOf, type Template } from './template.ts';
import './look.css';

const PAGE = 'octocat--templates.page';

export default feature((v) => {
  const templates = v.live<Template[]>('all');
  /** Above the message field: the list to choose from, or one with places to fill in. */
  const open = cell<{ chat: string | null; template: Template | null } | null>(null);

  const insert = (text: string) => {
    const draft = v.app.draft.get();
    const before = draft.text && !/\s$/.test(draft.text) ? `${draft.text}\n` : draft.text;
    // This sign stands for something that was sent along, and a template has nothing of that.
    v.app.draft.set({ text: before + text.replaceAll(CHIP, ''), chips: draft.chips });
    open.set(null);
  };
  const use = (template: Template) => {
    v.app.page.set(null);
    if (placesOf(template.text).length > 0) open.set({ chat: v.app.chat.get(), template });
    else insert(template.text);
  };

  function Fill({ template }: { template: Template }) {
    const [values, setValues] = useState<Record<string, string>>({});
    return (
      <form className="otp-fill" aria-label={template.name} onSubmit={(e) => { e.preventDefault(); insert(fill(template.text, values)); }} onKeyDown={(e) => e.key === 'Escape' && open.set(null)}>
        <header><b>{template.name}</b><IconButton label="Close" icon={X} onClick={() => open.set(null)} /></header>
        <p>{template.text}</p>
        {placesOf(template.text).map((name, i) => (
          <label key={name}><span>{name}</span><Input autoFocus={i === 0} value={values[name] ?? ''} onChange={(e) => setValues({ ...values, [name]: e.target.value })} /></label>
        ))}
        <Button size="sm" variant="primary" type="submit">Insert</Button>
      </form>
    );
  }
  function Choose() {
    const all = useLive(templates) ?? [];
    return (
      <div className="otp-fill" role="group" aria-label="Templates" onKeyDown={(e) => e.key === 'Escape' && open.set(null)}>
        <header><b>Templates</b><IconButton label="Close" icon={X} onClick={() => open.set(null)} /></header>
        {all.length === 0 && <p>There are none in this profile yet.</p>}
        <div className="otp-choices">
          {all.map((t, i) => <Button key={t.id} autoFocus={i === 0} size="sm" variant="outline" title={t.text} onClick={() => use(t)}>{t.name}</Button>)}
          <Button size="sm" variant="ghost" onClick={() => { open.set(null); v.app.page.set(PAGE); }}>Edit…</Button>
        </div>
      </div>
    );
  }
  v.add(AboveComposer, ({ chat }) => {
    const now = useLive(open);
    if (!now || now.chat !== (chat?.id ?? null)) return null;
    return now.template ? <Fill key={now.template.id} template={now.template} /> : <Choose />;
  });
  v.add(ComposerMenu, { title: 'Insert a template', icon: BookText, run: () => open.set({ chat: v.app.chat.get(), template: null }) }, { name: 'choose' });

  // Each template is a command of the search and one behind the slash, and they change with the templates.
  let added: Array<() => void> = [];
  const addAll = () => {
    for (const end of added) end();
    added = (templates.get() ?? []).flatMap((t) => [
      v.add(Command, { title: `Insert template: ${t.name}`, run: () => use(t) }, { name: `use-${t.id}` }),
      v.add(ComposerCommand, { about: t.text.slice(0, 80) }, { name: slashOf(t.name) }),
    ]);
  };
  v.onStop(templates.subscribe(addAll));
  addAll();
  v.add(Command, { title: 'Edit the templates', run: () => v.app.page.set(PAGE) }, { name: 'edit' });

  // A command only stands in the list, and nothing says that it was chosen. But the field then has its name and a space.
  v.onStop(v.app.draft.subscribe(() => {
    const [, name] = /^\/(\S+)\s$/.exec(v.app.draft.get().text) ?? [];
    const template = name && templates.get()?.find((t) => slashOf(t.name) === name);
    if (!template) return;
    // The field is in the middle of telling us.
    setTimeout(() => {
      if (v.app.draft.get().text.trim() !== `/${name}`) return;
      v.app.draft.set({ text: '', chips: [] });
      use(template);
    });
  }));

  function Edit({ template, onDone }: { template: Partial<Template>; onDone(): void }) {
    const [name, setName] = useState(template.name ?? '');
    const [text, setText] = useState(template.text ?? '');
    const [problem, setProblem] = useState<string | null>(null);
    const save = () => v.call('save', { ...template, name, text }).then(onDone, (error) => setProblem(error instanceof Error ? error.message : String(error)));
    const places = placesOf(text);
    return (
      <form className="otp-edit" aria-label={template.name ?? 'New template'} onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <label><span>Name</span><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label><span>Text</span><Textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} /></label>
        <small>{places.length > 0 ? `To fill in: ${places.join(', ')}` : 'Write {{what}} where something is to be filled in.'}{slashOf(name) && ` Typed as /${slashOf(name)}`}</small>
        {problem && <Alert variant="danger" title={problem} />}
        <footer><Button size="sm" variant="primary" type="submit">Save</Button><Button size="sm" variant="ghost" onClick={onDone}>Cancel</Button></footer>
      </form>
    );
  }

  v.add(Page, {
    title: 'Templates',
    icon: BookText,
    render: () => {
      const all = useLive(templates);
      const profiles = useLive(v.profiles);
      const profile = useLive(v.app.profile);
      const [editing, setEditing] = useState<string | null>(null);
      const [removed, setRemoved] = useState<Template | null>(null);
      const [said, setSaid] = useState<{ text: string; bad: boolean } | null>(null);
      const file = useRef<HTMLInputElement>(null);
      useEffect(() => { setEditing(null); setRemoved(null); setSaid(null); }, [profile]);
      const bring = async (chosen: File | undefined) => {
        if (!chosen) return;
        await v.call<number>('import', { json: await chosen.text() }).then((n) => setSaid({ text: `${n} imported`, bad: false }), (error) => setSaid({ text: error instanceof Error ? error.message : String(error), bad: true }));
      };
      const take = () => {
        const url = URL.createObjectURL(new Blob([JSON.stringify({ templates: (all ?? []).map(({ name, text }) => ({ name, text })) }, null, 2)], { type: 'application/json' }));
        const link = Object.assign(document.createElement('a'), { href: url, download: 'templates.json' });
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      };
      if (!all) return null;
      return (
        <div className="otp-page">
          <h1>Templates</h1>
          <p>Prompts that you write again and again, in the profile {profiles.find((p) => p.id === profile)?.name}. Take one from the plus menu, with a slash, or from the search.</p>
          <div className="otp-bar">
            <Button size="sm" variant="primary" onClick={() => setEditing('')}><Plus size={14} /> New template</Button>
            <Button size="sm" variant="outline" onClick={() => file.current!.click()}><Upload size={14} /> Import</Button>
            <Button size="sm" variant="outline" disabled={all.length === 0} onClick={take}><Download size={14} /> Export</Button>
            <input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => { void bring(e.target.files?.[0]); e.target.value = ''; }} />
          </div>
          {said && <Alert variant={said.bad ? 'danger' : 'success'} title={said.text} />}
          {removed && <div className="otp-bar" role="status">Removed “{removed.name}” <Button size="sm" variant="ghost" onClick={() => void v.call('save', removed).then(() => setRemoved(null), (error) => setSaid({ text: String(error), bad: true }))}>Undo</Button></div>}
          {editing === '' && <Edit template={{}} onDone={() => setEditing(null)} />}
          <ul aria-label="Templates">
            {all.map((t) => (
              <li key={t.id}>
                {editing === t.id ? <Edit template={t} onDone={() => setEditing(null)} /> : (
                  <div className="otp-row">
                    <span><b>{t.name}</b> <code>/{slashOf(t.name)}</code><br />{t.text}</span>
                    <Button size="sm" variant="ghost" onClick={() => setEditing(t.id)}>Edit</Button>
                    <Button size="sm" variant="ghost" onClick={() => void v.call('remove', { id: t.id }).then(() => setRemoved(t))}>Remove</Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      );
    },
  }, { name: 'page', order: 60 });
});
