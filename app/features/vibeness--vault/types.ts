/** An agent asks for a secret in a file. No value is ever in here. */
export interface Request {
  id: string;
  /** Without the host that it is on. */
  chat: string;
  /** What the agent wants: a name in the vault, or what it would be called there. */
  secret: string;
  /** Of the variable in the file. */
  name: string;
  /** In the folder of the chat. */
  file: string;
  folder: string;
  why: string;
  isNew: boolean;
  /** The file has this variable, and it is changed. */
  isChange: boolean;
  /** Git would take the file into a commit. */
  isOpen: boolean;
  at: number;
  state: 'waits' | 'written' | 'refused';
}
