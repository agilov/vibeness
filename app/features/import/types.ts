/** A conversation of the program of an agent. */
export interface FoundSession {
  agent: string;
  id: string;
  title: string;
  folder: string;
  at: number;
  /** Where it is here already. */
  chat: string | null;
}
