import { Button, Input, Select, setProfileColor } from '@vibeness/ui';
import { UsersRound } from 'lucide-react';
import { useState } from 'react';
import { feature, useLive, type Profile } from '@vibeness/sdk/window';
import { Page } from '@features/desktop';
import { SidebarTop } from '@features/sidebar';
import './profiles.css';

/** The base keeps the profiles; here they are switched and changed. Without this, a window stays in the one it is in. */
export default feature((v) => {
  const paint = () => {
    const own = v.base.profiles.get().find((p) => p.id === v.app.profile.get());
    if (own) setProfileColor(own.color);
  };
  paint();
  v.onStop(v.base.profiles.subscribe(paint));
  v.onStop(v.app.profile.subscribe(paint));

  function Switcher() {
    const all = useLive(v.base.profiles);
    const at = useLive(v.app.profile);
    if (all.length < 2) return null;
    return (
      <div className="prof-switch">
        <i />
        <span role="group" aria-label="Profile">
          <Select value={at} options={all.map((p) => ({ value: p.id, label: p.name }))} onValueChange={(id) => v.app.profile.set(id)} />
        </span>
      </div>
    );
  }

  function One({ p }: { p: Profile }) {
    const [name, setName] = useState(p.name);
    const [folder, setFolder] = useState(p.folder);
    const [color, setColor] = useState(p.color);
    const [error, setError] = useState<string | null>(null);
    const save = () => void v.base.call('profiles.change', { id: p.id, name, folder, color }).then(() => setError(null), (e: Error) => setError(e.message));
    return (
      <section aria-label={p.name}>
        <form onSubmit={(e) => { e.preventDefault(); save(); }}>
          <input type="color" aria-label="Colour" value={color} onChange={(e) => setColor(e.target.value)} />
          <Input aria-label="Name" value={name} onChange={(e) => setName(e.target.value)} />
          <Input aria-label="Folder" value={folder} onChange={(e) => setFolder(e.target.value)} />
          <Button type="submit" size="sm" variant="outline">Save</Button>
        </form>
        {error && <p role="alert">{error}</p>}
      </section>
    );
  }

  function View() {
    const all = useLive(v.base.profiles);
    const at = useLive(v.app.profile);
    const shared = useLive(v.base.agents).filter((a) => a.oneLogin && !a.missing);
    const [name, setName] = useState('');
    const [error, setError] = useState<string | null>(null);
    const add = (like?: string) =>
      void v.base.call('profiles.add', { name, like }).then(() => { setName(''); setError(null); }, (e: Error) => setError(e.message));
    return (
      <div className="prof">
        <p>Chats, tasks and logins of a profile stay in it. Which login an agent uses is set in Features, for the profile of this window.</p>
        {shared.length > 0 && <p>One login for all profiles: {shared.map((a) => a.title).join(', ')}.</p>}
        {all.map((p) => <One key={p.id} p={p} />)}
        <section>
          <form onSubmit={(e) => { e.preventDefault(); add(); }}>
            <span />
            <Input aria-label="New profile" placeholder="New profile" value={name} onChange={(e) => setName(e.target.value)} />
            <Button type="submit" size="sm" variant="primary" disabled={!name.trim()}>Add</Button>
            <Button type="button" size="sm" variant="ghost" disabled={!name.trim()} onClick={() => add(at)}>Copy this one</Button>
          </form>
          {error && <p role="alert">{error}</p>}
        </section>
      </div>
    );
  }
  v.add(SidebarTop, Switcher);
  v.add(Page, { title: 'Profiles', icon: UsersRound, render: View }, { name: 'page', order: 1 });
});
