/** The end counts: there it says what went wrong. */
const MOST = 20_000;

/**
 * Without comments, and with spaces for tabs: a shell that is typed into knows not every comment, and completes at a tab. What stands in quotes
 * stays as it is.
 */
function asCode(text: string): string {
  let code = '';
  let quote = '';
  for (let i = 0; i < text.length; i++) {
    const letter = text[i]!;
    if (letter === '\\' && quote !== "'") code += letter + (text[++i] ?? '');
    else if (quote) {
      if (letter === quote) quote = '';
      code += letter;
    } else if (letter === '#' && /(?:^|\s)$/.test(code.slice(-1))) {
      while (i + 1 < text.length && text[i + 1] !== '\n') i++;
    } else {
      if (letter === '"' || letter === "'" || letter === '`') quote = letter;
      code += letter === '\t' ? '  ' : letter;
    }
  }
  return code;
}

/**
 * Commands as they are typed into a shell, which ends after them. Several lines go into it as one, or the first program would read the others
 * as its input.
 */
export function asTyped(command: string): string {
  const written = command.replaceAll('\r\n', '\n').split('\n');
  // With a prompt in front, what has none is what the commands have said.
  const prompted = written.filter((line) => /^\s*[$%] \S/.test(line)).map((line) => line.replace(/^\s*[$%] /, ''));
  const text = (prompted.length > 0 ? prompted : written).join('\n');
  // The text of a document may look like anything.
  const code = (/<<-?\s*['"]?\w/.test(text) ? text : asCode(text)).trim();
  return code.includes('\n') || /[&;\\]$/.test(code) ? `{\r${code.replaceAll('\n', '\r')}\r}; exit` : `${code}; exit`;
}

const END = /;[ \r\x08]*e[ \r\x08]*x[ \r\x08]*i[ \r\x08]*t[^\n]*(?:\n|$)/g;

/** What a terminal has shown, as text: what was written over is gone, and so is everything up to the end of the command that was typed. */
export function plain(said: string, command: string): string {
  const text = said
    // The title of the window, colours, and moves of the cursor.
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[\d;?<>=]*[ -/]*[@-~]/g, '')
    .replace(/\x1b[()][\w]|\x1b[=>78cDEHM]/g, '')
    .replace(/[\x00-\x07\x0b\x0c\x0e-\x1f]/g, '');
  // It is shown as it is typed, and may be broken anywhere to fit into the line. The command may have such an end in it, too, and so may
  // what it says.
  const ends = [...asTyped(command).replaceAll('\r', '\n').matchAll(END)].length;
  const typed = [...text.matchAll(END)][ends - 1];
  const lines = text.slice(typed ? typed.index + typed[0].length : 0).replaceAll('\r\n', '\n').split('\n').map((line) => {
    // A progress bar writes the same line again and again. The last one counts.
    const last = line.replace(/\r+$/, '').split('\r').at(-1)!;
    let shown = '';
    for (const letter of last) shown = letter === '\b' ? shown.slice(0, -1) : shown + letter;
    return shown.trimEnd();
  });
  while (lines.length > 0 && /^(?:logout|exit|Saving session\.\.\.|\.\.\.(?:saving|copying).*|)$/.test(lines.at(-1)!)) lines.pop();
  while (lines[0] === '') lines.shift();
  const output = lines.join('\n');
  return output.length > MOST ? `[… ${output.length - MOST} characters before this were left out]\n${output.slice(-MOST)}` : output;
}

/** Lines as somebody has typed them, after all corrections. Keys that write nothing are none of it. */
export function typedLines(keys: string): string[] {
  const text = keys.replace(/\x1b\[200~|\x1b\[201~/g, '').replace(/\x1b(?:\][^\x07\x1b]*(?:\x07|\x1b\\)|[P_^][^\x1b]*\x1b\\|\[[\d;?<>=]*[ -/]*[@-~]|O.|.)/gs, '');
  return text.split(/[\r\n]/).map((line) => {
    let shown = '';
    for (const letter of line) {
      if (letter === '\x7f' || letter === '\b') shown = [...shown].slice(0, -1).join('');
      else if (letter === '\x15' || letter === '\x03') shown = '';
      else if (letter >= ' ') shown += letter;
    }
    return shown.trim();
  }).filter(Boolean);
}

/** A terminal repeats what is typed into a program, such as a one-time code. That is for the program and for nobody else. */
export function withoutTyped(output: string, typed: string[]): string {
  // Long ones first: a short one may be a part of them.
  for (const line of [...new Set(typed)].sort((a, b) => b.length - a.length)) {
    const escaped = line.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // One letter is an answer at the end of a question, and otherwise a letter like any other.
    output = output.replace(line.length < 4 ? new RegExp(`(^|[\\s:?>\\])])${escaped}(?=\\s*$)`, 'gm') : new RegExp(`()${escaped}`, 'g'), '$1[typed by the user]');
  }
  return output;
}
