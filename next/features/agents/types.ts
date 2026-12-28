/** An agent that the user has added. */
export interface Own {
  /** Chats remember their agent by it. */
  id: string;
  name: string;
  command: string;
  args: string[];
}

/** One of those Vibeness knows how to start. */
export interface Known extends Own {
  about: string;
  /** Without this program the agent is not there, whatever starts it. */
  program: string;
  install: string;
  signIn: string;
  /** What starts it if `command` is not installed. */
  npx?: string;
}

export const KNOWN: Known[] = [
  { id: 'pi', name: 'Pi', about: 'A small agent for models of many providers', program: 'pi', command: 'pi-acp', args: [], npx: 'pi-acp', install: 'npm install -g @earendil-works/pi-coding-agent pi-acp', signIn: 'pi' },
  { id: 'gemini', name: 'Gemini CLI', about: 'The agent of Google for the terminal', program: 'gemini', command: 'gemini', args: ['--experimental-acp'], install: 'npm install -g @google/gemini-cli', signIn: 'gemini' },
  { id: 'opencode', name: 'OpenCode', about: 'Open source, models of many providers', program: 'opencode', command: 'opencode', args: ['acp'], install: 'npm install -g opencode-ai', signIn: 'opencode auth login' },
  { id: 'goose', name: 'Goose', about: 'The agent of Block', program: 'goose', command: 'goose', args: ['acp'], install: 'brew install block-goose-cli', signIn: 'goose configure' },
];

/** As a shell would: quotes keep words together. Nothing else of a shell is understood. */
export function words(line: string): string[] {
  const all: string[] = [];
  let word: string | null = null;
  let quote = '';
  for (const c of line) {
    if (quote) {
      if (c === quote) quote = '';
      else word += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      word ??= '';
    } else if (/\s/.test(c)) {
      if (word !== null) all.push(word);
      word = null;
    } else word = (word ?? '') + c;
  }
  if (quote) throw new Error(`The quote ${quote} is not closed`);
  return word === null ? all : [...all, word];
}
