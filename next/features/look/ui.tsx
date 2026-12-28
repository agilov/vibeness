import { Button, Card, DEFAULT_APPEARANCE, setAppearance, Slider, SURFACES, THEMES, useAppearance, type Appearance } from '@vibeness/ui';
import { Moon, Palette, RotateCcw, Sun } from 'lucide-react';
import type { ReactNode } from 'react';
import { feature } from '@vibeness/sdk/window';
import { Page } from '@features/desktop';
import { Catalog } from './catalog.tsx';
import './look.css';

type Choice<T> = [id: T, label: string, icon?: ReactNode];
const MODES: Array<Choice<Appearance['mode']>> = [['dark', 'Dark', <Moon size={12} />], ['light', 'Light', <Sun size={12} />]];
const DENSITIES: Array<Choice<Appearance['density']>> = [['compact', 'Compact'], ['default', 'Default'], ['comfortable', 'Comfortable']];
const LINES: Array<Choice<Appearance['lines']>> = [['subtle', 'Subtle'], ['medium', 'Medium'], ['crisp', 'Crisp']];

function Choices<T extends string>({ name, all, now, onChoose }: { name: string; all: Array<Choice<T>>; now: T; onChoose(value: T): void }) {
  return (
    <div className="look-control">
      <span>{name}</span>
      <div className="look-choices" role="radiogroup" aria-label={name}>
        {all.map(([id, label, icon]) => <button key={id} type="button" role="radio" aria-checked={id === now} onClick={() => onChoose(id)}>{icon}{label}</button>)}
      </div>
    </div>
  );
}

/** Of this computer and not of a profile: it goes with the eyes and not with the work. */
export default feature((v) => {
  function View() {
    const look = useAppearance();
    const surfaces: ReadonlyArray<{ id: string; label: string }> = SURFACES[look.mode];
    return (
      <div className="look">
        <header>
          <div>
            <h1>Design System</h1>
            <p>The look of the whole app. The Vibeness theme has more settings.</p>
          </div>
          <Button variant="ghost" size="sm" onClick={() => setAppearance(DEFAULT_APPEARANCE)}><RotateCcw size={12} /> Reset</Button>
        </header>
        <Card fadingLines className="look-card">
          <div className="look-control">
            <span>Theme</span>
            <div className="look-themes" role="radiogroup" aria-label="Theme">
              {THEMES.map(({ id, label }) => (
                <button key={id} type="button" role="radio" aria-checked={id === look.theme} className="look-theme" onClick={() => setAppearance({ theme: id })}>
                  {/* A real piece of the theme: the attribute applies it to this element only. */}
                  <span className="look-preview" data-theme={id} aria-hidden="true"><i /><b>Freedom.</b><span><i /></span></span>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="look-grid">
            <Choices name="Appearance" all={MODES} now={look.mode} onChoose={(mode) => setAppearance({ mode })} />
            <Choices name="Density" all={DENSITIES} now={look.density} onChoose={(density) => setAppearance({ density })} />
            {look.theme === 'vibeness' && (
              <>
                <div className="look-control">
                  <span>Surface</span>
                  <div className="look-surfaces" role="radiogroup" aria-label="Surface">
                    {surfaces.map((s) => (
                      <button key={s.id} type="button" role="radio" aria-checked={look.surface[look.mode] === s.id} onClick={() => setAppearance({ surface: { ...look.surface, [look.mode]: s.id } })}>
                        <i data-theme="vibeness" {...{ [`data-surface-${look.mode}`]: s.id }} /> {s.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="look-control">
                  <span>Radius <output>{look.radius}px</output></span>
                  <div className="look-radius">
                    <Slider value={look.radius} min={0} max={18} step={1} aria-label="Radius" onValueChange={(radius) => setAppearance({ radius })} />
                    {[0, 6, 10, 14].map((radius) => <button key={radius} type="button" aria-label={`Radius ${radius}`} aria-pressed={look.radius === radius} onClick={() => setAppearance({ radius })}>{radius}</button>)}
                  </div>
                </div>
                <Choices name="Crosshair lines" all={LINES} now={look.lines} onChoose={(lines) => setAppearance({ lines })} />
              </>
            )}
          </div>
        </Card>
        <Catalog />
      </div>
    );
  }
  v.add(Page, { title: 'Design System', icon: Palette, render: View }, { name: 'page', order: 1 });
});
