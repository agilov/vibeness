/** `@vibeness/terminal`: exists once in a window, so that a copy of a feature needs no packages. Its styles are in `window.css`. */
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal, type ITheme } from '@xterm/xterm';

export interface Screen {
  /** `done` is called when it is on the screen. */
  write(text: string, done?: () => void): void;
  focus(): void;
  close(): void;
  /** What is selected; empty without a selection. */
  selected(): string;
  /** Says when that changes. */
  onSelect(changed: () => void): void;
}

const COLOURS = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'];

/** It wants its colours as values: those of the `--term-*` tokens. */
function theme(): ITheme {
  const styles = getComputedStyle(document.documentElement);
  const token = (name: string) => styles.getPropertyValue(`--term-${name}`).trim();
  return {
    background: token('bg'),
    foreground: token('fg'),
    cursor: token('cursor'),
    cursorAccent: token('bg'),
    selectionBackground: token('selection'),
    ...Object.fromEntries(COLOURS.flatMap((c) => [[c, token(c)], [`bright${c[0]!.toUpperCase()}${c.slice(1)}`, token(`bright-${c}`)]])),
  };
}

/** A terminal that fills `host`. `onText` gets what is typed, and what the terminal itself answers to programs. */
export function openScreen(host: HTMLElement, { onText, onSize }: { onText(text: string): void; onSize(cols: number, rows: number): void }): Screen {
  const terminal = new Terminal({
    theme: theme(),
    fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim(),
    fontSize: 13,
    lineHeight: 1.3,
    cursorBlink: true,
    cursorStyle: 'bar',
    scrollback: 5_000,
  });
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  terminal.loadAddon(new WebLinksAddon());
  terminal.open(host);
  terminal.onData(onText);

  let told = '';
  const measure = () => {
    if (host.clientWidth === 0 || host.clientHeight === 0) return;
    fit.fit();
    const now = `${terminal.cols} ${terminal.rows}`;
    if (now === told) return;
    told = now;
    onSize(terminal.cols, terminal.rows);
  };
  let frame = 0;
  const resized = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(measure);
  });
  resized.observe(host);
  const painted = new MutationObserver(() => (terminal.options.theme = theme()));
  painted.observe(document.documentElement, { attributeFilter: ['data-theme', 'data-mode'] });

  return {
    write: (text, done) => terminal.write(text, done),
    focus: () => terminal.focus(),
    selected: () => terminal.getSelection(),
    onSelect: (changed) => void terminal.onSelectionChange(changed),
    close: () => {
      cancelAnimationFrame(frame);
      resized.disconnect();
      painted.disconnect();
      terminal.dispose();
    },
  };
}
