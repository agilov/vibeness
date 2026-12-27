/** How long something lives. All that a feature adds belongs to its scope and ends with it. */
export class Scope {
  private ends: Array<() => unknown> = [];
  private over = false;

  get stopped(): boolean {
    return this.over;
  }

  /** Called when the scope ends; at once if it already has, as with work that finished too late. */
  onStop(end: () => unknown): void {
    if (this.over) void end();
    else this.ends.push(end);
  }

  /** The newest first. One that fails does not keep the others from ending. */
  async stop(): Promise<void> {
    if (this.over) return;
    this.over = true;
    for (const end of this.ends.reverse()) {
      try {
        await end();
      } catch (error) {
        console.error('While stopping:', error);
      }
    }
    this.ends = [];
  }
}
