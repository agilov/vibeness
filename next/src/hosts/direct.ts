import type { Taken } from './relay.ts';
import type { Pipe } from './wire.ts';

/** A connection that somebody has opened to this computer, of whatever kind. */
export interface Socket {
  send(message: string | Uint8Array): void;
  close(): void;
  onMessage(on: (message: string | Uint8Array) => void): void;
  onClose(on: () => void): void;
}

/** The same bytes as through the relay, without one: whoever holds the devices need not know the difference. */
export function takeDirect(socket: Socket, take: (pipe: Pipe) => Taken): void {
  const taken = take({ send: (bytes) => socket.send(bytes), close: () => socket.close() });
  socket.onMessage((message) => {
    if (typeof message !== 'string') taken.hear(message);
    else if (message === 'ping') socket.send('pong');
    else socket.close();
  });
  socket.onClose(() => taken.end());
}
