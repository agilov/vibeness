import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { World } from './world.ts';

interface Hook {
  type: string;
  command: string;
  asyncRewake?: boolean;
}

/**
 * A session a person has open in Claude Code, next to Vibeness: listed among its open sessions, with a
 * transcript on disk. Runs the hooks from its settings like the real one, checked with 2.1.353: a hook
 * with `asyncRewake` waits in the background, and when it ends with code 2, its stderr becomes a message.
 */
export class ClaudeCodeSession {
  readonly id = randomUUID();
  private readonly process: ChildProcess;
  private readonly hooks = new Set<ChildProcess>();
  private parent: string | null = null;
  private busy = false;
  private waiting: string[] = [];

  constructor(
    private readonly world: World,
    private readonly title: string,
  ) {
    this.process = spawn('sleep', ['600'], { stdio: 'ignore' });
    this.register();
  }

  private get registration(): string {
    return `.claude/sessions/${this.process.pid}.json`;
  }

  private register(): void {
    this.world.writeHomeFile(
      this.registration,
      JSON.stringify({
        pid: this.process.pid,
        sessionId: this.id,
        cwd: this.world.workspace,
        kind: 'interactive',
        entrypoint: 'claude-desktop',
        name: this.title,
        status: this.busy ? 'busy' : 'idle',
      }),
    );
  }

  private get transcript(): string {
    return path.join(
      this.world.home,
      '.claude/projects',
      this.world.workspace.replace(/[^a-zA-Z0-9]/g, '-'),
      `${this.id}.jsonl`,
    );
  }

  private record(entry: Record<string, unknown>): void {
    const uuid = randomUUID();
    const line = JSON.stringify({
      parentUuid: this.parent,
      uuid,
      sessionId: this.id,
      cwd: this.world.workspace,
      timestamp: new Date().toISOString(),
      ...entry,
    });
    this.parent = uuid;
    if (existsSync(this.transcript)) appendFileSync(this.transcript, `${line}\n`);
    else this.world.writeHomeFile(path.relative(this.world.home, this.transcript), `${line}\n`);
  }

  private reply(text: string): void {
    this.record({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } });
  }

  /** The user writes in Claude Code. */
  start(text: string): void {
    this.record({ type: 'user', message: { role: 'user', content: text } });
    this.busy = true;
    this.register();
    this.runHooks('UserPromptSubmit');
  }

  /** The agent answers, then takes what arrived in the meantime. */
  finish(text: string): void {
    this.reply(text);
    for (const message of this.waiting.splice(0)) this.answer(message);
    this.busy = false;
    this.register();
    this.runHooks('Stop');
  }

  private answer(message: string): void {
    const text = message.match(/<vibeness-message[^>]*>\n([\s\S]*?)\n<\//)?.[1] ?? message;
    this.reply(`Claude Code heard: ${text}`);
  }

  private runHooks(event: string): void {
    const file = path.join(this.world.home, '.claude/settings.json');
    if (!existsSync(file)) return;
    const { hooks = {} } = JSON.parse(readFileSync(file, 'utf8')) as { hooks?: Record<string, Array<{ hooks: Hook[] }>> };
    for (const hook of (hooks[event] ?? []).flatMap((h) => h.hooks)) {
      const child = spawn('/bin/sh', ['-c', hook.command], {
        env: { ...this.world.env, CLAUDE_PID: String(this.process.pid) },
        stdio: ['pipe', 'ignore', 'pipe'],
      });
      this.hooks.add(child);
      let stderr = '';
      child.stderr.on('data', (d) => (stderr += d));
      child.stdin.on('error', () => {});
      child.stdin.end(JSON.stringify({ session_id: this.id, hook_event_name: event }));
      child.on('close', (code) => {
        this.hooks.delete(child);
        if (code === 2 && hook.asyncRewake) this.wake(event, stderr);
      });
    }
  }

  private wake(event: string, stderr: string): void {
    const prompt = `<task-notification>\n<summary>${event} hook feedback</summary>\n</task-notification>\n<system-reminder>\n${event} hook blocking error from command "${event}": ${stderr}\n</system-reminder>`;
    if (this.busy) {
      this.record({ type: 'attachment', attachment: { type: 'queued_command', prompt, commandMode: 'task-notification' } });
      this.waiting.push(stderr);
      return;
    }
    this.record({ type: 'user', message: { role: 'user', content: prompt }, promptSource: 'system' });
    this.answer(stderr);
    this.runHooks('Stop');
  }

  close(): void {
    rmSync(path.join(this.world.home, this.registration), { force: true });
    this.process.kill();
    for (const hook of this.hooks) hook.kill();
  }
}
