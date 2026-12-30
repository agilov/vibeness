/**
 * The relay on Cloudflare: a Worker that looks at the pass, and a Durable Object for each host. It is built into one file
 * (`scripts/release.ts`) and goes into the account of the user, whose free plan is enough. The only setting is the secret `RELAY_KEY`.
 *
 * Between two messages a room may be forgotten, and then costs nothing. So nothing here may run on a clock, and what is known of a
 * socket is attached to it.
 */
import { admit, PROTOCOL, type Seat } from './pass.ts';
import { Room, type Guest } from './room.ts';

/** As much of the types of Cloudflare as is needed here: theirs would replace those of the browser everywhere else. */
interface Inside extends WebSocket {
  accept(): void;
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): unknown;
}
interface State {
  acceptWebSocket(socket: Inside): void;
  getWebSockets(): Inside[];
  setWebSocketAutoResponse(pair: unknown): void;
  getWebSocketAutoResponseTimestamp(socket: Inside): Date | null;
}
interface Env {
  RELAY_KEY: string;
  ROOMS: { idFromName(name: string): unknown; get(id: unknown): { fetch(url: string, init: object): Promise<Response> } };
}
declare const WebSocketPair: new () => { 0: WebSocket; 1: Inside };
declare const WebSocketRequestResponsePair: new (request: string, response: string) => unknown;

/** Only the Worker below reaches a room, so nobody outside can set it. */
const SEAT = 'x-seat';
const opened = (webSocket: WebSocket) => new Response(null, { status: 101, webSocket, headers: { 'sec-websocket-protocol': PROTOCOL } } as ResponseInit);

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    const isSocket = request.headers.get('upgrade')?.toLowerCase() === 'websocket';
    const admitted = isSocket ? await admit(env.RELAY_KEY, pathname, request.headers.get('sec-websocket-protocol')) : null;
    if (!admitted) return new Response('A relay of Vibeness\n', { status: pathname === '/' ? 200 : 404 });
    if ('role' in admitted) return env.ROOMS.get(env.ROOMS.idFromName(admitted.room)).fetch('https://room/', { headers: { upgrade: 'websocket', [SEAT]: JSON.stringify(admitted) } });
    // A failed upgrade tells nothing, so the reason goes through an open socket.
    const { 0: outside, 1: inside } = new WebSocketPair();
    inside.accept();
    inside.send(JSON.stringify({ op: 'error', ...admitted, now: Date.now() }));
    inside.close(1008, admitted.code);
    return opened(outside);
  },
};

export class HostRoom {
  private readonly room: Room<Inside>;

  constructor(private readonly state: State) {
    // Answered without waking the room.
    state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    this.room = new Room<Inside>({
      all: () => state.getWebSockets().filter((socket) => socket.readyState === WebSocket.OPEN),
      guest: (socket) => socket.deserializeAttachment() as Guest | null,
      keep: (socket, guest) => socket.serializeAttachment(guest),
      send(socket, message) {
        try {
          socket.send(message);
        } catch {
          // It is closing; its end does the rest.
        }
      },
      close(socket, code, why) {
        try {
          socket.close(code, why);
        } catch {
          // It is closed.
        }
      },
      pingedAt: (socket) => state.getWebSocketAutoResponseTimestamp(socket)?.getTime() ?? 0,
    });
  }

  fetch(request: Request): Response {
    const seat = JSON.parse(request.headers.get(SEAT)!) as Seat;
    const { 0: outside, 1: inside } = new WebSocketPair();
    const full = this.room.enter(seat, () => {
      this.state.acceptWebSocket(inside);
      return inside;
    });
    if (full !== null) {
      inside.accept();
      inside.send(JSON.stringify({ op: 'error', code: 'full', message: full }));
      inside.close(1013, 'full');
    }
    return opened(outside);
  }

  webSocketMessage(socket: Inside, message: string | ArrayBuffer): void {
    this.room.hear(socket, typeof message === 'string' ? message : new Uint8Array(message));
  }
  webSocketClose(socket: Inside): void {
    this.room.left(socket);
  }
  webSocketError(socket: Inside): void {
    this.room.left(socket);
  }
}
