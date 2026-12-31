export interface Running {
  /** Of the first process, which has started the others. */
  pid: number;
  command: string;
  seconds: number;
  /** Where it listens. */
  ports: number[];
}
