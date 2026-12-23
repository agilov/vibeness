import {
  HARNESS_THEMES,
  setAppearance,
  type ThemeId,
  themeOf,
  useAppearance,
} from '@vibeness/ui/theme';

/** Chooses the look of the window for chats of one harness. */
export function HarnessThemePicker({ harnessId, name }: { harnessId: string; name: string }) {
  const appearance = useAppearance();
  const own = HARNESS_THEMES[harnessId];
  if (!own) return null;
  const current = themeOf(appearance, harnessId);

  const choose = (theme: ThemeId) => {
    const others = appearance.ownStyle.filter((id) => id !== harnessId);
    setAppearance({ ownStyle: theme === own ? [...others, harnessId] : others });
  };

  const options: Array<{ theme: ThemeId; label: string }> = [
    { theme: 'vibeness', label: 'Vibeness' },
    { theme: own, label: `${name} style` },
  ];
  return (
    <fieldset className="vn-theme-picker">
      <legend>Theme of its chats</legend>
      {options.map(({ theme, label }) => (
        <label key={theme} className="vn-theme-option">
          <input
            type="radio"
            name={`theme-${harnessId}`}
            checked={current === theme}
            onChange={() => choose(theme)}
          />
          {/* A real piece of the theme: the attribute applies it to this element only. */}
          <span className="vn-theme-preview" data-theme={theme} aria-hidden="true">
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
