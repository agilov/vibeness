import { setAppearance, THEMES, useAppearance } from '@vibeness/ui/theme';

/** Chooses the look of the whole app. */
export function ThemePicker() {
  const { theme: current } = useAppearance();
  return (
    <fieldset className="vn-theme-picker">
      <legend className="vn-ds-label">Theme</legend>
      {THEMES.map(({ id, label }) => (
        <label key={id} className="vn-theme-option">
          <input type="radio" name="theme" checked={current === id} onChange={() => setAppearance({ theme: id })} />
          {/* A real piece of the theme: the attribute applies it to this element only. */}
          <span className="vn-theme-preview" data-theme={id} aria-hidden="true">
            <span className="vn-theme-preview-bubble" />
            <span className="vn-theme-preview-text">Freedom.</span>
            <span className="vn-theme-preview-frame">
              <i />
            </span>
          </span>
          <span>{label}</span>
        </label>
      ))}
    </fieldset>
  );
}
