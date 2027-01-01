import { Circle, Mic, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { IconButton, useLive, usePane, withChip, type Chat, type WindowApi } from '@vibeness/sdk/window/internal';
import { REASONS } from './recognition.ts';
import { RECORDED } from './recorded.ts';

/** The agent gets it as a file, and those may have 15 MB. At this rate it is far from that. */
const LONGEST_S = 15 * 60;
const BITS = 32_000;
const KINDS = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/ogg;codecs=opus'];
const timeOf = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export const mayRecord = () => typeof MediaRecorder !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function';

const asBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.readAsDataURL(blob);
  });

interface Recording {
  recorder: MediaRecorder;
  /** What was said is not wanted any more. */
  isDropped: boolean;
}

/** Where nothing writes down what is said: the sound itself goes into the message, as a file. */
export const recording = (v: WindowApi) =>
  function Record({ chat, why }: { chat: Chat | null; /** Why it is not written down, if the user has tried that. */ why: string | null }) {
    const [seconds, setSeconds] = useState<number | null>(null);
    const [error, setError] = useState<string | null>(null);
    const running = useRef<Recording | null>(null);
    const isFocused = useLive(usePane(v).isFocused);
    const profile = useLive(v.app.profile);
    const id = chat?.id ?? null;
    useEffect(() => () => {
      if (!running.current) return;
      running.current.isDropped = true;
      running.current.recorder.stop();
    }, [id, profile, isFocused]);
    useEffect(() => {
      if (seconds === null) return;
      if (seconds >= LONGEST_S) return running.current?.recorder.stop();
      const timer = setTimeout(() => setSeconds(seconds + 1), 1_000);
      return () => clearTimeout(timer);
    }, [seconds]);

    const start = async () => {
      setError(null);
      const draft = v.app.draftOf(id);
      let sound: MediaStream;
      try {
        sound = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (e) {
        return setError((e as Error).name === 'NotAllowedError' ? REASONS['not-allowed']! : (e as Error).name === 'NotFoundError' ? REASONS['audio-capture']! : (e as Error).message);
      }
      const parts: Blob[] = [];
      const begun = Date.now();
      const recorder = new MediaRecorder(sound, { mimeType: KINDS.find((kind) => MediaRecorder.isTypeSupported(kind)), audioBitsPerSecond: BITS });
      const own: Recording = { recorder, isDropped: false };
      recorder.ondataavailable = ({ data }) => parts.push(data);
      recorder.onstop = () => {
        for (const track of sound.getTracks()) track.stop();
        if (running.current === own) running.current = null;
        setSeconds(null);
        if (own.isDropped) return;
        const whole = new Blob(parts, { type: recorder.mimeType });
        const end = /mp4/.test(recorder.mimeType) ? 'm4a' : /ogg/.test(recorder.mimeType) ? 'ogg' : 'webm';
        const name = `${RECORDED} ${timeOf(Math.max(1, Math.round((Date.now() - begun) / 1_000))).replace(':', '.')}.${end}`;
        void asBase64(whole).then((data) => draft.set(withChip(draft.get(), { kind: 'file', name, type: 'application/octet-stream', data })), (e: Error) => setError(e.message));
      };
      running.current = own;
      recorder.start();
      setSeconds(0);
    };
    const isOn = seconds !== null;
    return (
      <span className="voice">
        {(isOn || error) && <span className="voice-heard" role={error ? 'alert' : 'status'}>{error ?? <><Circle size={9} className="voice-records" /> {timeOf(seconds!)}</>}</span>}
        <IconButton label={isOn ? 'Stop recording' : 'Record a voice message'} about={isOn ? undefined : `The agent gets the recording as a file. ${why ?? 'Nothing here writes down what you say.'}`} icon={isOn ? Square : Mic} isOn={isOn} onClick={() => (isOn ? running.current?.recorder.stop() : void start())} />
      </span>
    );
  };
