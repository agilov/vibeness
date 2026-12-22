import { expect, test } from 'bun:test';
import {
  base64ToBytes,
  base64UrlToBytes,
  decodePairingToken,
  deriveSharedAesKey,
  encodePairingToken,
  encryptTunnelMessage,
  generateIdentityKeyPair,
  MAX_CHUNK_RAW_BYTES,
  type PairingTokenPayload,
} from './relay-protocol.ts';

test('pairing tokens survive a round trip', () => {
  const payload: PairingTokenPayload = {
    v: 1,
    mode: 'direct',
    nodeId: 'node_1',
    name: 'Сервер',
    directUrl: 'https://host.test',
    secret: 's3cret',
  };
  expect(decodePairingToken(encodePairingToken(payload))).toMatchObject(payload);
  expect(() => decodePairingToken('nope')).toThrow('Invalid pairing token');
});

test('both sides derive the same key and can read each other', async () => {
  const [client, host, stranger] = await Promise.all([
    generateIdentityKeyPair(),
    generateIdentityKeyPair(),
    generateIdentityKeyPair(),
  ]);
  const clientKey = await deriveSharedAesKey(client.privateKeyJwk, host.publicKeyB64, 'session');
  const hostKey = await deriveSharedAesKey(host.privateKeyJwk, client.publicKeyB64, 'session');
  const strangerKey = await deriveSharedAesKey(stranger.privateKeyJwk, client.publicKeyB64, 'session');

  const [frame] = await encryptTunnelMessage(clientKey, { t: 'ping', ts: 5 }, 'client', 'c1');
  if (frame.op !== 'e2ee') throw new Error('Expected an encrypted frame');
  const decrypt = async (key: CryptoKey) =>
    JSON.parse(
      new TextDecoder().decode(
        await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: base64UrlToBytes(frame.iv) as BufferSource },
          key,
          base64ToBytes(frame.ct) as BufferSource,
        ),
      ),
    );
  expect(await decrypt(hostKey)).toEqual({ t: 'ping', ts: 5 });
  expect(decrypt(strangerKey)).rejects.toThrow();
});

test('splits messages that do not fit into one relay frame', async () => {
  const pair = await generateIdentityKeyPair();
  const key = await deriveSharedAesKey(pair.privateKeyJwk, pair.publicKeyB64, 's');
  const body = 'x'.repeat(MAX_CHUNK_RAW_BYTES * 2);
  const frames = await encryptTunnelMessage(key, { t: 'http_res', reqId: 'r', status: 200, body }, 'daemon', 'c');
  expect(frames.length).toBe(3);
});
