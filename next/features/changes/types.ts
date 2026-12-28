export interface Changes {
  root: string;
  /** Trees of git, before and after. */
  before: string;
  after: string;
  files: Array<{ path: string; added: number; removed: number; binary: boolean }>;
  undone: boolean;
}

/** Of one chat, by the id of the answer. */
export type OfChat = Record<string, Changes>;
/** As a window gets it. */
export type Shown = Record<string, Pick<Changes, 'files' | 'undone'>>;
