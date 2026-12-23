# Themes

A chat can use the look of Vibeness or a look in the style of its harness. The whole window follows
the chat on screen, at once, and **nothing moves**: themes change colours, shapes and the font of
answers, never sizes or spacing.

## How the CSS is built

```text
packages/ui/src
  styles.css            the order of the layers: reset, tokens, themes, vendor, primitives, app
  tokens/geometry.css   sizes, line heights, control heights: shared by all themes
  tokens/theme.css      light/dark, and theme tokens with a default
  themes/<id>.css       one theme: only tokens, nothing else
  primitives.css        buttons, inputs, cards (.ds-*)
  theme.ts              names of the themes, the user's settings
apps/desktop/src/ui/styles/   one file per part of the window
```

`theme.ts` writes `data-theme`, `data-mode`, `data-density` and the surfaces to `<html>`. That is the
whole switch: no component renders again and no style is computed in JavaScript. The one exception is
the terminal, which is a canvas and reads the `--term-*` tokens.

`data-theme` also works on any element, for a preview of a theme inside another one.

## Rules

`packages/ui/tests/css.test.ts` checks them:

- **Components take every colour, radius, font and text size from a token**, and never ask which theme
  is on. If a theme needs something a component cannot do yet, add a token with a default to
  `tokens/theme.css`.
- **Themes set only theme tokens**, for light and dark with `light-dark()`. Geometry is off limits.
- A text size always comes with its line height: `--font-size-sm` with `--leading-sm`.
- Paddings, gaps and margins are written in place, on a 2px grid. Borders are 1px in every theme; to
  hide one, make it transparent.
- Text has a contrast of at least 4.5 in every theme.

`apps/desktop/tests/e2e/app/themes.spec.ts` opens every screen in all themes, light and dark, and
fails if any element moves or changes its size. The screens are listed in `tests/e2e/screens.ts`; add
new ones there.

## Add a theme for a harness

1. Copy `themes/claude.css` to `themes/<id>.css` and change the values.
2. Import it in `styles.css`.
3. In `theme.ts`, add the id to `ThemeId` and the harness to `HARNESS_THEMES`. The choice appears on the
   page of the harness by itself.
4. Run `bun run --cwd packages/ui test`: it lists missing tokens and weak contrast.
5. Run `bun run build` and `bun run --cwd apps/desktop test:e2e themes`.

Take the values, not the code, from the harness's own app. Do not ship its fonts or logos: use a
system or openly licensed font of the same character.

## What makes a theme recognisable

| Token | Vibeness | Claude |
| --- | --- | --- |
| `--accent` | colour of the profile | clay |
| `--bg-selected` | tinted with the accent | neutral grey |
| `--font-prose` | interface font | system serif |
| `--frame-lines`, `--frame-ring` | lines that cross at the corners | a solid hairline |
| `--line-tip` | separators fade out | separators run to the edge |
| `--stage-glow`, `--stage-grid` | glow and grid behind an empty chat | plain |
