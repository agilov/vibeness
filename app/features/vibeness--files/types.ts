/** Somebody else has written the file since it was read. */
export const CHANGED = 'The file has changed on the disk since you began';

/** A file as it was meant, or null where there is none. By what was asked for. */
export type Known = Record<string, { path: string; line?: number } | null>;

export type Shown = { size: number; at: number } & (
  | { kind: 'text'; text: string; isCut: boolean }
  /** `data`: as it can be put into the address of a picture or a frame. */
  | { kind: 'picture'; data: string }
  /** `data`: in base64. */
  | { kind: 'pdf'; data: string }
  | { kind: 'folder'; names: string[] }
  | { kind: 'other' }
);
