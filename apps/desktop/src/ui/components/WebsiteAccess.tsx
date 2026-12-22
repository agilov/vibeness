import { Check, Copy, Globe, Link2, Loader2, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Card, Input } from '@vibeness/ui/primitives';
import { localApiFetch } from '../api';

interface GuestInfo {
  id: string;
  origin: string;
  workspace: string;
  connected: boolean;
  expiresAt: number;
}

const folderName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

function until(ts: number): string {
  const minutes = Math.max(1, Math.round((ts - Date.now()) / 60_000));
  if (minutes < 90) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 36 ? `${hours} h` : `${Math.round(hours / 24)} days`;
}

/** Links that let a website chat with the local agent, and the websites that have one. */
export function WebsiteAccess() {
  const [guests, setGuests] = useState<GuestInfo[]>([]);
  const [origin, setOrigin] = useState('');
  const [relayUrl, setRelayUrl] = useState('');
  const [link, setLink] = useState<{ id: string; origin: string; link: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const res = await localApiFetch('/guests');
    if (!res.ok) return;
    const data = (await res.json()) as { relayUrl: string | null; guests: GuestInfo[] };
    setGuests(data.guests);
    setRelayUrl((prev) => prev || data.relayUrl || '');
  }, []);

  // Shows when a website opens its link.
  useEffect(() => {
    const load = () => void refresh().catch(() => {});
    load();
    const timer = setInterval(load, 3000);
    return () => clearInterval(timer);
  }, [refresh]);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await localApiFetch('/guests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ origin, relayUrl }),
      });
      const data = (await res.json()) as { ok: boolean; error?: string; id: string; origin: string; link: string };
      if (!data.ok) throw new Error(data.error || 'Could not create a link');
      setLink(data);
      setOrigin('');
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    await localApiFetch(`/guests?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    setLink((prev) => (prev?.id === id ? null : prev));
    await refresh();
  };

  return (
    <Card className="vn-hosts-share-card">
      <section aria-label="Websites" className="vn-guests">
        <div className="vn-hosts-share-head">
          <div className="vn-hosts-share-title">
            <Globe size={15} />
            <span>Chat from a Website</span>
          </div>
          <p className="vn-hosts-subtitle">
            A website gets one chat with Claude Code in the current project folder. It cannot open your
            terminal or other chats, and every edit and command waits for your approval here. Claude can
            read any file in that folder and quote it to the website, so choose the folder accordingly.
          </p>
        </div>

        <form
          className="vn-hosts-form-grid"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <div className="vn-hosts-field-row">
            <div className="vn-hosts-field">
              <label htmlFor="vn-guest-origin">Website</label>
              <Input
                id="vn-guest-origin"
                value={origin}
                onChange={(e) => setOrigin(e.target.value)}
                placeholder="https://example.com"
                spellCheck={false}
              />
            </div>
            <div className="vn-hosts-field">
              <label htmlFor="vn-guest-relay">Relay</label>
              <Input
                id="vn-guest-relay"
                value={relayUrl}
                onChange={(e) => setRelayUrl(e.target.value)}
                placeholder="wss://relay.example.com"
                spellCheck={false}
              />
            </div>
          </div>
          <div className="vn-hosts-form-actions">
            <Button
              type="submit"
              variant="secondary"
              size="sm"
              disabled={busy || !origin.trim() || !relayUrl.trim()}
            >
              {busy ? <Loader2 size={13} className="vn-spin" /> : <Link2 size={13} />}
              Create link
            </Button>
          </div>
        </form>

        {error && (
          <div className="vn-hosts-error" role="alert">
            {error}
          </div>
        )}

        {link && (
          <div>
            <div className="vn-hosts-token-box">
              <code data-testid="guest-link">{link.link}</code>
              <Button
                variant="ghost"
                size="sm"
                aria-label="Copy link"
                onClick={() => {
                  void navigator.clipboard?.writeText(link.link);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1800);
                }}
              >
                {copied ? <Check size={13} /> : <Copy size={13} />}
              </Button>
            </div>
            <p className="vn-hosts-hint">
              Paste it on {link.origin}. It works once, within an hour, and is not shown again.
            </p>
          </div>
        )}

        {guests.length > 0 && (
          <ul className="vn-guest-list" aria-label="Websites with access">
            {guests.map((g) => (
              <li key={g.id}>
                <div className="vn-host-meta">
                  <div className="vn-host-name-row">
                    <span className="vn-host-name">{g.origin}</span>
                    <Badge variant="outline">{g.connected ? 'Has access' : 'Link not used yet'}</Badge>
                  </div>
                  <div className="vn-host-sub" title={g.workspace}>
                    {folderName(g.workspace)} · {g.connected ? 'access' : 'link'} ends in {until(g.expiresAt)}
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`End access of ${g.origin}`}
                  title="End access"
                  onClick={() => void remove(g.id)}
                >
                  <Trash2 size={13} />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </Card>
  );
}
