import { Mic, MicOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { cell, ComposerAction, feature, IconButton, useLive, usePane, type Chat } from '@vibeness/sdk/window/internal';
import { BeforeSend } from '@vibeness/sdk/window/preview';
import { languageNow, REASONS, IS_OFF, type Known, type Recognition } from './recognition.ts';
import { mayRecord, recording } from './record.tsx';
import { talking } from './talk.tsx';
import './voice.css';

export default feature((v) => {
  const { SpeechRecognition, webkitSpeechRecognition } = window as Known;
  const Recognizer = SpeechRecognition ?? webkitSpeechRecognition;
  const Record = recording(v);
  // Without either, there is no button that could only fail.
  if (!Recognizer) return void (mayRecord() && v.add(ComposerAction, ({ chat }: { chat: Chat | null }) => <Record chat={chat} why={null} />));
  /** Why what is said is not written down here, once somebody has tried. Until the window is loaded again, it is recorded instead. */
  const isDeaf = cell<string | null>(null);

  /** Of the dictation that goes on: the words that are not sure yet. Takes them and ends it. */
  let takeRest: (() => string) | null = null;
  v.add(BeforeSend, () => takeRest?.() ?? '');

  function Dictate({ chat }: { chat: Chat | null }) {
    const [heard, setHeard] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const running = useRef<Recognition | null>(null);
    /** By the user, with the button. */
    const isStopped = useRef(false);
    const profile = useLive(v.app.profile);
    const id = chat?.id ?? null;
    const isFocused = useLive(usePane(v).isFocused);
    // What is said belongs to the chat it was begun in.
    useEffect(() => () => {
      const last = running.current;
      running.current = null;
      last?.abort();
      setHeard(null);
    }, [id, profile, isFocused]);

    const start = () => {
      const draft = v.app.draftOf(id);
      const recognition = new Recognizer!();
      recognition.lang = languageNow(v.settings.get());
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.onresult = ({ resultIndex, results }) => {
        // What was on its way when it ended.
        if (running.current !== recognition) return;
        let open = '';
        for (let i = resultIndex; i < results.length; i++) {
          const said = results[i]![0]!.transcript;
          if (!results[i]!.isFinal) open += said;
          else if (said.trim()) {
            const { text, chips } = draft.get();
            draft.set({ text: `${text}${text && !/\s$/.test(text) ? ' ' : ''}${said.trim()}`, chips });
          }
        }
        setHeard(open);
      };
      recognition.onerror = ({ error: reason, message }) => {
        // What was ended here is over already, and nobody has to hear of it.
        if (running.current !== recognition || isStopped.current || reason === 'no-speech') return;
        // The microphone may be allowed, and what writes the words down is still turned off. WebKit calls that "aborted".
        const isOff = /siri|dictation/i.test(message ?? '') ? IS_OFF : reason === 'service-not-allowed' || reason === 'network' ? REASONS[reason]! : null;
        if (isOff && mayRecord()) isDeaf.set(isOff);
        if (isOff) setError(isOff);
        else setError(REASONS[reason] ?? `Dictation has ended: ${message || reason}`);
      };
      recognition.onend = () => {
        if (running.current !== recognition) return;
        running.current = null;
        setHeard(null);
      };
      running.current = recognition;
      isStopped.current = false;
      setError(null);
      setHeard('');
      try {
        recognition.start();
      } catch (e) {
        running.current = null;
        setHeard(null);
        setError((e as Error).message);
      }
    };
    const deaf = useLive(isDeaf);
    const isOn = heard !== null;
    useEffect(() => {
      if (heard === null) return;
      takeRest = () => {
        const last = running.current;
        running.current = null;
        last?.abort();
        setHeard(null);
        return heard;
      };
      return () => void (takeRest = null);
    }, [heard]);
    return (
      <span className="voice">
        {(heard || error) && <span className="voice-heard" role={error ? 'alert' : 'status'}>{error ?? heard}{error && deaf && ' Until then, the microphone records a voice message.'}</span>}
        {deaf ? <span onClickCapture={() => setError(null)}><Record chat={chat} why={deaf} /></span> : <IconButton label={isOn ? 'Stop dictation' : 'Dictate'} icon={isOn ? MicOff : Mic} isOn={isOn} onClick={() => {
          if (!isOn) return start();
          isStopped.current = true;
          running.current?.stop();
        }} />}
      </span>
    );
  }
  v.add(ComposerAction, Dictate);
  talking(v, Recognizer);
});
