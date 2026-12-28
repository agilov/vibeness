import { Button, setAppearance, SURFACES, THEMES, useAppearance, type Appearance } from '@vibeness/ui';
import { Palette } from 'lucide-react';
import { feature } from '@vibeness/sdk/window';
import { Page } from '@features/desktop';
import './look.css';

const DENSITIES: Array<[Appearance['density'], string]> = [['compact', 'Compact'], ['default', 'Usual'], ['comfortable', 'Comfortable']];

/** Of this computer and not of a profile: it goes with the eyes and not with the work. */
export default feature((v) => {
  function Choices<T extends string>({ name, all, now, onChoose }: { name: string; all: Array<[T, string]>; now: T; onChoose(value: T): void }) {
    return (
      <section>
        <h2>{name}</h2>
        <div className="look-choices" role="radiogroup" aria-label={name}>
          {all.map(([id, label]) => <Button key={id} role="radio" aria-checked={id === now} size="sm" variant={id === now ? 'secondary' : 'ghost'} onClick={() => onChoose(id)}>{label}</Button>)}
        </div>
      </section>
    );
  }

  function View() {
    const look = useAppearance();
    return (
      <div className="look">
        <section>
          <h2>Theme</h2>
          <div className="look-themes" role="radiogroup" aria-label="Theme">
            {THEMES.map(({ id, label }) => (
              // It shows itself: the tokens of the theme hold inside.
              <button key={id} type="button" role="radio" aria-checked={id === look.theme} className="look-theme" data-theme={id} data-mode={look.mode} onClick={() => setAppearance({ theme: id })}>
                {label}
                <i aria-hidden="true">{['--bg-surface', '--accent', '--text-primary'].map((token) => <span key={token} style={{ background: `var(${token})` }} />)}</i>
              </button>
            ))}
          </div>
        </section>
        <Choices name="Mode" all={[['dark', 'Dark'], ['light', 'Light']]} now={look.mode} onChoose={(mode) => setAppearance({ mode })} />
        {look.theme === 'vibeness' && look.mode === 'dark' && <Choices name="Surface" all={SURFACES.dark.map((s) => [s.id, s.label])} now={look.surface.dark} onChoose={(dark) => setAppearance({ surface: { ...look.surface, dark } })} />}
        {look.theme === 'vibeness' && look.mode === 'light' && <Choices name="Surface" all={SURFACES.light.map((s) => [s.id, s.label])} now={look.surface.light} onChoose={(light) => setAppearance({ surface: { ...look.surface, light } })} />}
        <Choices name="Density" all={DENSITIES} now={look.density} onChoose={(density) => setAppearance({ density })} />
      </div>
    );
  }
  v.add(Page, { title: 'Look', icon: Palette, render: View }, { name: 'page', order: 2 });
});
