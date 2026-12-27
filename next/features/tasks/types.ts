export interface Task {
  id: string;
  title: string;
  brief: string;
  folder: string;
  state: 'proposed' | 'started' | 'done' | 'dropped';
  /** Works on it. */
  chat?: string;
  result?: string;
}
