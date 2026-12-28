import { AgentKind, askProgram, feature, findProgram, type Account, type LoginOf } from '@vibeness/sdk';

const soon = () => new Promise((r) => setTimeout(r, 20));

export default feature((v) => {
  const program = () => String(v.settings().get().program ?? '');
  v.add(
    AgentKind,
    {
      title: 'Museum',
      mark: { color: 'var(--accent)', lines: 'M2 8H14', shape: 'M8 2L10 8L8 14Z' },
      signIn: 'museum login',
      careful: { mode: 'ask', meta: { museum: true } },
      command: async () => {
        await soon();
        const node = findProgram('bun') ?? findProgram('node');
        return node && program() ? { command: node, args: [program(), '--offers', 'config'], env: { MUSEUM_COMMAND: 'yes' } } : { missing: 'Say which program' };
      },
      env: async ({ folder, settings }: LoginOf) => {
        await soon();
        return { MUSEUM_HOME: folder, MUSEUM_SETTING: String(settings.program), MUSEUM_NONE: null };
      },
      account: async (): Promise<Account> => {
        const { code, out } = await askProgram(process.execPath, ['--version'], { env: { MUSEUM: '1', PATH: null }, cwd: '/', timeoutMs: 5_000 });
        return { signedIn: code === 0, name: out.trim() === '' ? undefined : 'visitor' };
      },
    },
    { name: 'agent', order: 50 },
  );
});
