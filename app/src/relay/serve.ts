/**
 * The relay on a server of the user (`hosts/relay-here.ts`). It needs no certificate, because what goes through is
 * sealed and its key is never sent (`pass.ts`).
 */
import { admit, PROTOCOL, type Seat } from './pass.ts';
import { MOST_BYTES, Room, type Guest } from './room.ts';

type Data = { seat: Seat; guest: Guest | null; pingedAt: number } | { refused: object };
type Socket = Bun.ServerWebSocket<Data>;

export interface RelayOptions {
  key: string;
  port: number;
  /** Everywhere, unless something in front of it leads here. */
  hostname?: string;
}

export function startRelay({ key, port, hostname }: RelayOptions): { port: number; stop(): void } {
  const rooms = new Map<string, { room: Room<Socket>; sockets: Set<Socket> }>();
  const roomOf = (name: string) => {
    let own = rooms.get(name);
    if (!own) {
      const sockets = new Set<Socket>();
      const known = (socket: Socket) => socket.data as Extract<Data, { seat: Seat }>;
      own = {
        sockets,
        room: new Room<Socket>({
          all: () => [...sockets],
          guest: (socket) => known(socket).guest,
          keep: (socket, guest) => void (known(socket).guest = guest),
          send: (socket, message) => void socket.send(message),
          close: (socket, code, why) => socket.close(code, why),
          pingedAt: (socket) => known(socket).pingedAt,
        }),
      };
      rooms.set(name, own);
    }
    return own;
  };
  const refuse = (socket: Socket, why: object) => {
    socket.send(JSON.stringify({ op: 'error', ...why }));
    socket.close(1008);
  };

  const server = Bun.serve<Data>({
    port,
    ...(hostname && { hostname }),
    async fetch(request, self) {
      const { pathname } = new URL(request.url);
      const isSocket = request.headers.get('upgrade')?.toLowerCase() === 'websocket';
      const admitted = isSocket ? await admit(key, pathname, request.headers.get('sec-websocket-protocol')) : null;
      if (!admitted) return new Response('A relay of Vibeness\n', { status: pathname === '/' ? 200 : 404 });
      const data: Data = 'role' in admitted ? { seat: admitted, guest: null, pingedAt: 0 } : { refused: { ...admitted, now: Date.now() } };
      if (!self.upgrade(request, { data, headers: { 'sec-websocket-protocol': PROTOCOL } })) return new Response('', { status: 400 });
    },
    websocket: {
      maxPayloadLength: MOST_BYTES + 1_000,
      // Both sides ping every 55 seconds.
      idleTimeout: 150,
      // One that does not take what is sent to it must not fill the memory of the server.
      backpressureLimit: 32 << 20,
      closeOnBackpressureLimit: true,
      open(socket) {
        if ('refused' in socket.data) return refuse(socket, socket.data.refused);
        const { room, sockets } = roomOf(socket.data.seat.room);
        const full = room.enter(socket.data.seat, () => (sockets.add(socket), socket));
        if (full !== null) refuse(socket, { code: 'full', message: full });
      },
      message(socket, message) {
        if ('refused' in socket.data) return;
        if (message === 'ping') {
          socket.data.pingedAt = Date.now();
          return void socket.send('pong');
        }
        rooms.get(socket.data.seat.room)?.room.hear(socket, message);
      },
      close(socket) {
        if ('refused' in socket.data) return;
        const { room: name } = socket.data.seat;
        const own = rooms.get(name);
        if (!own?.sockets.delete(socket)) return;
        own.room.left(socket);
        if (own.sockets.size === 0) rooms.delete(name);
      },
    },
  });
  // Not waited for: Bun is done only when the last socket has said so, and the other side may be gone already.
  return { port: server.port!, stop: () => void server.stop(true) };
}
