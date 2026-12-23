# Themes

The whole app has one theme: Vibeness, Claude, Codex or Antigravity. The user chooses it in Customize →
Design System. It does not depend on the harness of the chat on screen. A switch takes effect at once, and
**nothing moves**: themes change colours, shapes and the font of answers, never sizes or spacing.

Light or dark and the density apply to every theme. Surface, radius and crosshair lines are settings of the
Vibeness theme, so the page shows them only there.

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

## Add a theme

1. Copy `themes/claude.css` to `themes/<id>.css` and change the values.
2. Import it in `styles.css`.
3. In `theme.ts`, add it to `ThemeId` and `THEMES`. The choice appears in Design System by itself.
4. Run `bun run --cwd packages/ui test`: it lists missing tokens and weak contrast.
5. Run `bun run build` and `bun run --cwd apps/desktop test:e2e themes`.

For a theme in the style of another app, take the values, not the code. Do not ship its fonts or logos: use a
system or openly licensed font of the same character.

## What makes a theme recognisable

| Token | Vibeness | Claude | Codex | Antigravity |
| --- | --- | --- | --- | --- |
| `--accent` | patina `#2f6b5e` ([reference](../assets/references/README.md)) | clay | black or white | blue |
| `--bg-canvas`, dark | the chosen surface | neutral grey | neutral grey | almost black |
| `--bg-selected` | tinted with the accent | neutral | neutral | neutral |
| `--font-prose` | interface font | system serif | interface font | Google Sans, if installed |
| `--code-ink` | tinted with the accent | tinted with the accent | text colour | gold, red in light mode |
| `--radius-md` | the user's setting | 10px | 12px | 14px |
| `--frame-lines`, `--frame-ring` | lines that cross at the corners | a solid hairline | a stronger hairline | a hairline, blue in focus |
| `--stage-glow`, `--stage-grid` | glow and grid behind an empty chat | plain | plain | plain |

`--harness-claude`, `--harness-codex` and `--harness-agy` are the same in every theme: they mark the
chats in the sidebar.

To compare the themes, take pictures of the same screen in each:

```bash
bun run shot --scenario showcase --click "discount codes" --theme claude
bun run shot --scenario showcase --click "discount codes" --theme codex --light
```
