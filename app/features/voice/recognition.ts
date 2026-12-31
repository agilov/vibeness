/** As browsers have it. TypeScript does not know it. */
export interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string; message?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
export type Known = { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };

export const IS_OFF = 'Dictation is turned off on this Mac. Turn it on in System Settings → Keyboard → Dictation, and try again.';
export const REASONS: Record<string, string> = {
  'not-allowed': 'The microphone is not allowed. It can be changed in the settings of the browser or of the system.',
  'service-not-allowed': 'Dictation is turned off in the settings of the system.',
  'audio-capture': 'There is no microphone.',
  network: 'What writes it down cannot be reached.',
};

export const languageNow = ({ language }: { language?: unknown }): string => (typeof language === 'string' && language !== 'system' ? language : navigator.language);
