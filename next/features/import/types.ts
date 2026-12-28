/** A profile of the older Vibeness, and what there is to bring. */
export interface FoundProfile {
  id: string;
  name: string;
  color: string;
  icon?: string;
  chats: number;
  /** Not here yet. */
  fresh: number;
  /** Were brought, and have gone on there since. */
  changed: string[];
  /** Were brought, and removed here. */
  removed: number;
  /** Cannot be read. */
  damaged: number;
  /** It was brought. `removed`: and is not here any more. */
  here: boolean | 'removed';
  /** What will not be as it was. */
  notes: string[];
}

export interface Result {
  brought: number;
  profiles: number;
  /** Could be read, and were refused here. */
  failed: number;
  /** Messages that waited for the user there and were never sent. */
  unsent: number;
  /** What the user has to do. */
  notes: string[];
}

export interface Job {
  /** There is an older Vibeness. */
  there: boolean;
  /** To be asked about at the first start. */
  offer: boolean;
  /** `stopped`: the core has ended in the middle. What is here is whole, and the rest can follow. */
  status: 'idle' | 'running' | 'done' | 'stopped';
  done: number;
  all: number;
  result: Result | null;
}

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
