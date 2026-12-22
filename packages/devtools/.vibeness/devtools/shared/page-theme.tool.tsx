import { useEffect, useState } from 'react';
import { defineTool } from 'virtual:vibeness-web-sdk';

type ThemeMode = 'auto' | 'dark' | 'light';

export default defineTool({
  id: 'page-theme',
  title: 'Page Theme',
  description: 'Toggle the host page color scheme live without reloading.',
  category: 'UI',
  render(ctx) {
    const [theme, setTheme] = useState<ThemeMode>(() => ctx.storage.get<ThemeMode>('mode', 'auto'));

    useEffect(() => {
      const docEl = ctx.page.document?.documentElement;
      if (!docEl) return;
      if (theme === 'auto') {
        docEl.style.colorScheme = '';
        docEl.removeAttribute('data-theme');
      } else {
        docEl.style.colorScheme = theme;
        docEl.setAttribute('data-theme', theme);
      }
      ctx.storage.set('mode', theme);
    }, [theme, ctx]);

    const apply = (next: ThemeMode) => {
      setTheme(next);
      ctx.log('set_theme', { theme: next });
    };

    return (
      <ctx.ui.Row gap={6}>
        {(['auto', 'dark', 'light'] as const).map((mode) => (
          <ctx.ui.Button
            key={mode}
            variant={theme === mode ? 'primary' : 'default'}
            onClick={() => apply(mode)}
          >
            {mode[0].toUpperCase() + mode.slice(1)}
          </ctx.ui.Button>
        ))}
      </ctx.ui.Row>
    );
  },
});
