import { describe, expect, test } from 'bun:test';
import { parseOffer } from './offer.ts';

const ADDRESS = 'https://editor.test/connect/CODE';
const GOOD = { relay: 'wss://relay.test', mcp: { url: 'https://editor.test/mcp', headers: { A: 'b' } } };

describe('offer of a website', () => {
  test('is accepted with its own MCP server', () => {
    expect(parseOffer(ADDRESS, GOOD)).toMatchObject({ origin: 'https://editor.test', mcp: GOOD.mcp });
  });

  test.each([
    ['an MCP server elsewhere', { ...GOOD, mcp: { url: 'https://other.test/mcp' } }, 'same website'],
    ['an MCP server on this computer', { ...GOOD, mcp: { url: 'http://localhost:3000/mcp' } }, 'same website'],
    ['an unencrypted relay', { ...GOOD, relay: 'ws://relay.test' }, 'wss'],
    ['no MCP server', { relay: GOOD.relay }, 'no MCP server'],
    ['broken headers', { ...GOOD, mcp: { ...GOOD.mcp, headers: { A: 1 } } }, 'not valid'],
    ['nothing', null, 'no relay'],
  ])('is refused with %s', (_name, offer, message) => {
    expect(() => parseOffer(ADDRESS, offer)).toThrow(message);
  });

  test('is refused from a website without https', () => {
    expect(() => parseOffer('http://editor.test/connect/CODE', GOOD)).toThrow('https');
  });
});
