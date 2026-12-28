import { AgentTool, askProgram, feature } from '@vibeness/sdk';
import { inWords, nothing, parse, type Status, type Target } from './git.ts';

const WHILE_WORKING = 1_500;
const AT_REST = 5_000;

export default feature((v) => {
  // Looking must not get in the way of a git that the agent runs.
  const git = (folder: string, ...args: string[]) => askProgram('git', ['-C', folder, ...args], { env: { GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C'  } });

  const look = async (folder: string): Promise<Status> => {
    const isNewShown = v.settings().get().untracked !== false;
    const { code, out, errors } = await git(folder, 'status', '--porcelain=v2', '--branch', '-z', `--untracked-files=${isNewShown ? 'normal' : 'no'}`);
    if (code === 0) return parse(folder, out);
    if (code === null) return nothing(folder, 'Git did not answer. Is it installed?');
    return nothing(folder, /not a git repository/.test(errors) ? 'This folder is not in a git repository.' : errors.trim());
  };

  v.stream<Target, Status>('status', ({ chat, folder }, send) => {
    let ended = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last = '';
    let isLooking = false;
    const statusNow = () => v.chats.list.get().find((c) => c.id === chat)?.status;
    const again = async () => {
      if (isLooking || ended) return;
      isLooking = true;
      clearTimeout(timer);
      // A chat of a remote host names a folder over there.
      const now = chat !== null && !v.chats.list.get().some((c) => c.id === chat) ? nothing(folder, 'This chat is on another computer.') : await look(folder).catch((error) => nothing(folder, String(error)));
      isLooking = false;
      if (ended) return;
      if (JSON.stringify(now) !== last) send(now);
      last = JSON.stringify(now);
      timer = setTimeout(again, statusNow() === 'working' ? WHILE_WORKING : AT_REST);
    };
    let before = statusNow();
    const stops = [
      v.chats.list.subscribe(() => {
        const now = statusNow();
        if (now !== before) void again();
        before = now;
      }),
      v.settings().subscribe(() => void again()),
    ];
    void again();
    return () => {
      ended = true;
      clearTimeout(timer);
      for (const stop of stops) stop();
    };
  });

  v.action('diff', async ({ folder, path, isNew }: { folder: string; path: string; isNew: boolean }) => {
    const top = (await git(folder, 'rev-parse', '--show-toplevel')).out.trim();
    const { out } = isNew ? await git(top, 'diff', '--no-ext-diff', '--no-index', '--', '/dev/null', path) : await git(top, 'diff', '--no-ext-diff', 'HEAD', '--', path);
    return out.slice(0, 50_000);
  });

  v.add(
    AgentTool,
    {
      description: 'The git branch and the changed files of the folder of this chat, as the user sees them beside it.',
      input: {},
      run: async (_, chat) => inWords(await look(chat.folder)),
    },
    { name: 'status' },
  );
});
