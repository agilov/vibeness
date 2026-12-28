import { Mic, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { feature, useLive, type Chat } from '@vibeness/sdk/window';
import { BeforeSend, ComposerAction } from '@features/composer';
import './voice.css';

/** As browsers have it. TypeScript does not know it. */
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type Known = { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };

const REASONS: Record<string, string> = {
  'not-allowed': 'The microphone is not allowed. It can be changed in the settings of the browser or of the system.',
  'service-not-allowed': 'Dictation is turned off in the settings of the system.',
  'audio-capture': 'There is no microphone.',
  network: 'What writes it down cannot be reached.',
};

export default feature((v) => {
  const { SpeechRecognition, webkitSpeechRecognition } = window as Known;
  const Recognizer = SpeechRecognition ?? webkitSpeechRecognition;
  // Without it, there is no button that could only fail.
  if (!Recognizer) return;

  /** Of the dictation that goes on: the words that are not sure yet. Takes them and ends it. */
  let takeRest: (() => string) | null = null;
  v.add(BeforeSend, () => takeRest?.() ?? '');

  function Dictate({ chat }: { chat: Chat | null }) {
    const [heard, setHeard] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const running = useRef<Recognition | null>(null);
    const profile = useLive(v.app.profile);
    const id = chat?.id ?? null;
    // What is said belongs to the chat it was begun in.
    useEffect(() => () => {
      const last = running.current;
      running.current = null;
      last?.abort();
      setHeard(null);
    }, [id, profile]);

    const start = () => {
      const draft = v.app.draftOf(id);
      const recognition = new Recognizer!();
      recognition.lang = navigator.language;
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
      recognition.onerror = ({ error: reason }) => {
        if (reason !== 'aborted' && reason !== 'no-speech') setError(REASONS[reason] ?? `Dictation has ended: ${reason}`);
      };
      recognition.onend = () => {
        if (running.current !== recognition) return;
        running.current = null;
        setHeard(null);
      };
      running.current = recognition;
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
        {(heard || error) && <span className="voice-heard" role={error ? 'alert' : 'status'}>{error ?? heard}</span>}
        <button type="button" className="voice-button" data-on={isOn} aria-pressed={isOn} aria-label={isOn ? 'Stop dictation' : 'Dictate'} title={isOn ? 'Stop dictation' : 'Dictate'} onClick={() => (isOn ? running.current?.stop() : start())}>
          {isOn ? <Square size={12} /> : <Mic size={15} />}
        </button>
      </span>
    );
  }
  v.add(ComposerAction, Dictate);
});
