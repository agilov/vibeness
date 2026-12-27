import net from 'node:net';

/**
 * The address of Vibeness. The program holds it, so it stays while cores come and go: a connection that arrives when
 * there is none waits for the next one.
 */
export class Door {
  private readonly server = net.createServer({ pauseOnConnect: true }, (outside) => void this.lead(outside));
  private readonly guests = new Set<net.Socket>();
  private port = Promise.withResolvers<number>();
  private isOpen = false;

  listen(port: number): Promise<void> {
    if (this.server.listening) return Promise.resolve();
    return new Promise((resolve, reject) => {
      this.server.once('error', reject).listen(port, '127.0.0.1', () => {
        this.server.off('error', reject);
        resolve();
      });
    });
  }

  /** From now on to this core. */
  open(port: number): void {
    if (this.isOpen) this.shut();
    this.isOpen = true;
    this.port.resolve(port);
  }

  /** New connections wait. Those that are there stay with the core they have. */
  shut(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.port = Promise.withResolvers<number>();
  }

  private async lead(outside: net.Socket): Promise<void> {
    this.guests.add(outside);
    outside.on('error', () => outside.destroy());
    outside.once('close', () => this.guests.delete(outside));
    const port = await this.port.promise;
    if (outside.destroyed) return;
    const inside = net.connect(port, '127.0.0.1');
    inside.on('error', () => outside.destroy());
    inside.once('close', () => outside.destroy());
    outside.once('close', () => inside.destroy());
    inside.once('connect', () => {
      outside.pipe(inside);
      inside.pipe(outside);
      outside.resume();
    });
  }

  close(): void {
    this.server.close();
    for (const guest of this.guests) guest.destroy();
  }
}
