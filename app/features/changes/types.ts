/** A file as it was: whether it can be run, and under which name its bytes are kept. */
export interface Version {
  mode: '100644' | '100755';
  blob: string;
}

export interface Changed {
  /** As seen from the folder of the chat. */
  path: string;
  before: Version | null;
  after: Version | null;
  added: number;
  removed: number;
  binary: boolean;
  /** An edit of the agent says that it was this file. */
  named: boolean;
  /** It cannot be taken back: it is too large to be kept twice, or no file at all. */
  stays?: 'large' | 'link';
  /** Only the user could read it. */
  private?: true;
}

export interface Changes {
  folder: string;
  files: Changed[];
  /** The agent has done something that names no files, such as a command. */
  ran: boolean;
  /** Taken back at the moment. Only these can be brought back. */
  undone: string[];
  /** Of these, what was taken back because the chat has gone back to before this answer. It comes again with the answer. */
  back?: string[];
}

/** Of one chat, by the id of the answer, as a window gets it. */
export type ShownFile = Omit<Changed, 'before' | 'after' | 'private'>;
export type Shown = Record<string, Pick<Changes, 'ran' | 'undone' | 'back'> & { files: ShownFile[] }>;
