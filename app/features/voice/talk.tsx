import { AudioLines, Mic, X } from 'lucide-react';
import { AboveComposer, cell, Command, ComposerAction, IconButton, SendMessage, statusOf, useLive, usePane, type Chat, type WindowApi } from '@vibeness/sdk/window/internal';
import { IS_OFF, languageNow, REASONS, type Recognition } from './recognition.ts';
import { languageOfText, sentencesOf } from './speak.ts';

type State = 'listens' | 'waits' | 'speaks' | 'asked';
interface Talk {
  /** Null until the first words have made one. */
  chat: string | null;
  state: State;
  heard: string;
  error: string | null;
}
const SAYS: Record<State, string> = { listens: 'Listening', waits: 'The agent works', speaks: 'Speaking', asked: 'The agent waits for your answer above' };

/** The best voice there is for a language: one that was loaded onto this computer before one of a server, and a good one before a simple one. */
function voiceFor(language: string): SpeechSynthesisVoice | null {
  const [own] = language.toLowerCase().split('-');
  const rank = (voice: SpeechSynthesisVoice) => (/premium|siri|natural/i.test(voice.name) ? 4 : /enhanced/i.test(voice.name) ? 3 : voice.default ? 1 : 0) + (voice.lang.toLowerCase().replace('_', '-') === language.toLowerCase() ? 1 : 0) + (voice.localService ? 5 : 0);
  return speechSynthesis.getVoices().filter((voice) => voice.lang.toLowerCase().split(/[-_]/)[0] === own).sort((a, b) => rank(b) - rank(a))[0] ?? null;
}

/**
 * A conversation: it listens, sends after a pause, says the answer while it is being written, and listens again. While it speaks it does not listen, or it
 * would hear itself.
 */
export function talking(v: WindowApi, Recognizer: new () => Recognition): void {
  if (typeof speechSynthesis === 'undefined') return;
  const talk = cell<Talk | null>(null);
  const patch = (some: Partial<Talk>) => talk.get() && talk.set({ ...talk.get()!, ...some });

  let recognition: Recognition | null = null;
  let pause: ReturnType<typeof setTimeout> | undefined;
  const deaf = () => {
    clearTimeout(pause);
    const last = recognition;
    recognition = null;
    last?.abort();
  };

  let stopFollowing: (() => void) | null = null;
  /** Counts the turns, so that what comes late from one before says nothing. */
  let turn = 0;
  const quiet = () => {
    turn++;
    stopFollowing?.();
    stopFollowing = null;
    speechSynthesis.cancel();
  };

  const end = (error: string | null = null) => {
    const last = talk.get();
    if (!last) return;
    deaf();
    quiet();
    if (last.chat !== null) void v.call('talks', { chat: last.chat, on: false }).catch(() => {});
    talk.set(null);
    trouble.set(error);
  };
  const trouble = cell<string | null>(null);

  const listen = () => {
    deaf();
    quiet();
    patch({ state: 'listens', heard: '' });
    const own = new Recognizer();
    recognition = own;
    own.lang = languageNow(v.settings.get());
    own.continuous = true;
    own.interimResults = true;
    /** Some end by themselves after a while of silence, and go on with nothing of what was said. */
    let before = '';
    own.onresult = ({ results }) => {
      if (recognition !== own) return;
      const heard = [before, ...Array.from({ length: results.length }, (_, i) => results[i]![0]!.transcript.trim())].filter(Boolean).join(' ');
      patch({ heard });
      clearTimeout(pause);
      if (heard) pause = setTimeout(() => void say(heard), (Number(v.settings.get().pause) || 1.6) * 1_000);
    };
    own.onerror = ({ error, message }) => {
      if (recognition !== own || error === 'no-speech') return;
      end(/siri|dictation/i.test(message ?? '') ? IS_OFF : (REASONS[error] ?? `The conversation has ended: ${message || error}`));
    };
    own.onend = () => {
      if (recognition !== own) return;
      before = talk.get()?.heard ?? '';
      // Not at once: one that ends right away again would never let anybody else do something.
      setTimeout(() => {
        if (recognition !== own) return;
        try {
          own.start();
        } catch (e) {
          end((e as Error).message);
        }
      }, 250);
    };
    try {
      own.start();
    } catch (e) {
      end((e as Error).message);
    }
  };

  const say = async (text: string) => {
    deaf();
    const now = talk.get();
    if (!now) return;
    patch({ state: 'waits', heard: text });
    const nth = ++turn;
    try {
      await v.call('talks', { chat: now.chat, on: true });
      const before = now.chat === null ? 0 : (v.chats.live(now.chat).get().messages.length ?? 0);
      const send = v.read(SendMessage).get();
      if (!send) throw new Error('There is no message field');
      const chat = await send.value(text, now.chat);
      if (nth !== turn || !talk.get()) return;
      if (now.chat === null) {
        patch({ chat });
        void v.call('talks', { chat, on: true }).catch(() => {});
      }
      follow(chat, before, nth);
    } catch (e) {
      end((e as Error).message);
    }
  };

  /** Says what the agent answers. `before`: so many messages were there when it was asked. */
  const follow = (chat: string, before: number, nth: number) => {
    const live = v.chats.live(chat);
    let said = 0;
    let saying = 0;
    let isOver = false;
    const spoken = languageNow(v.settings.get());
    const settle = () => {
      if (nth !== turn) return;
      if (isOver && saying === 0) listen();
      else if (saying === 0 && talk.get()?.state === 'speaks') patch({ state: 'waits' });
    };
    const look = () => {
      const now = live.get();
      if (nth !== turn || !now.id) return;
      const answers = now.messages.slice(before).filter((m) => m.role === 'agent');
      const status = statusOf(now);
      isOver = answers.length > 0 && status !== 'working' && status !== 'asks';
      if (status === 'asks') patch({ state: 'asked' });
      else if (talk.get()?.state === 'asked') patch({ state: 'waits' });
      // Each piece between two tools stands for itself.
      const parts = answers.flatMap((m) => m.parts).flatMap((p) => (p.type === 'text' ? [p.text] : []));
      const isWritten = (i: number) => isOver || i < parts.length - 1;
      const sentences = parts.flatMap((text, i) => sentencesOf(text, isWritten(i)));
      const error = answers.at(-1)?.error;
      if (isOver && error && sentences.length === 0) sentences.push('The answer has failed.');
      for (const sentence of sentences.slice(said)) {
        const words = new SpeechSynthesisUtterance(sentence);
        words.lang = languageOfText(sentence, spoken);
        words.voice = voiceFor(words.lang);
        saying++;
        words.onstart = () => nth === turn && talk.get()?.state !== 'asked' && patch({ state: 'speaks', heard: sentence });
        words.onend = words.onerror = () => {
          saying--;
          settle();
        };
        speechSynthesis.speak(words);
      }
      said = Math.max(said, sentences.length);
      settle();
    };
    stopFollowing = live.subscribe(look);
    look();
  };

  const start = () => {
    trouble.set(null);
    // Some browsers speak only if the first time comes with a click.
    speechSynthesis.cancel();
    speechSynthesis.speak(Object.assign(new SpeechSynthesisUtterance(' '), { volume: 0 }));
    talk.set({ chat: v.app.chat.get(), state: 'listens', heard: '', error: null });
    listen();
  };
  // Whoever goes elsewhere does not talk here any more. The chat that has just begun is that of the conversation.
  v.onStop(v.app.chat.subscribe(() => {
    const now = talk.get();
    if (now && now.chat !== v.app.chat.get() && !(now.chat === null && now.state === 'waits')) end();
  }));
  v.onStop(v.app.profile.subscribe(() => end()));
  v.onStop(() => end());
  /** Esc takes the word from it, and when it listens, ends all of it. While the agent works it stops the agent, as ever. */
  const onKey = (e: KeyboardEvent) => {
    const now = talk.get();
    if (e.key !== 'Escape' || e.defaultPrevented || !now || v.app.page.get() !== null || (now.state !== 'speaks' && now.state !== 'listens')) return;
    e.preventDefault();
    e.stopPropagation();
    if (now.state === 'speaks') listen();
    else end();
  };
  window.addEventListener('keydown', onKey, true);
  v.onStop(() => window.removeEventListener('keydown', onKey, true));

  v.add(ComposerAction, () => {
    const isFocused = useLive(usePane(v).isFocused);
    const all = useLive(talk);
    const now = isFocused ? all : null;
    const isOwner = useLive(v.client).kind === 'owner';
    return isOwner ? <span className="talk-begin"><IconButton icon={AudioLines} label={now ? 'End the conversation' : 'Talk with the agent'} isOn={now !== null} onClick={() => (now ? end() : start())} /></span> : null;
  }, { name: 'talk', order: 10 });
  v.add(Command, { title: 'Talk with the agent', run: () => (talk.get() ? end() : start()) }, { name: 'talk' });
  v.add(AboveComposer, ({ chat }: { chat: Chat | null }) => {
    const now = useLive(talk);
    const error = useLive(trouble);
    const isFocused = useLive(usePane(v).isFocused);
    if (!isFocused) return null;
    if (error && !now) return <p role="alert" className="talk-error">{error}</p>;
    if (!now || (now.chat !== null && chat !== null && now.chat !== chat.id)) return null;
    return (
      <div className="talk" role="group" aria-label="Conversation" data-state={now.state}>
        <i aria-hidden="true"><b /><b /><b /><b /></i>
        <span role="status">{SAYS[now.state]}</span>
        <q>{now.heard}</q>
        {now.state === 'speaks' && <IconButton icon={Mic} label="Speak yourself (Esc)" onClick={listen} />}
        <IconButton icon={X} label="End the conversation" onClick={() => end()} />
      </div>
    );
  }, { name: 'talk', order: 1 });
}
