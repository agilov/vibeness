import type { RelayIdentity } from '@vibeness/sdk';

/** Tools of the website itself: an MCP server on the same origin. */
export interface SiteMcp {
  url: string;
  headers: Record<string, string>;
}

/** What one website may do: write in one chat, until the end of `until`. */
export interface Access {
  id: string;
  /** The only website that may use it, such as `https://example.com`. */
  origin: string;
  agent: string;
  profile: string;
  /** It brings tools of its own. */
  tools: boolean;
  /** `link`: nobody has opened it yet. `asks`: a website has, and waits for the owner. */
  state: 'link' | 'asks' | 'open';
  until: number;
  chat?: string;
  /** Only for the half in the core. */
  kept?: {
    relay: string;
    identity: RelayIdentity;
    /** Of the link, as a hash. */
    secret: string;
    /** Of the browser that has opened the link first. It is of no use to any other. */
    key?: string;
    mcp?: SiteMcp;
  };
}
