import {
  Check,
  Copy,
  Globe,
  KeyRound,
  Laptop,
  Loader2,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useState } from 'react';
import type { RemoteHostConfig } from '../../server/hosts';
import type { VibenessProfile } from '../../server/profiles';
import { localApiFetch } from '../api';
import { Badge, Button, Card, Input } from '@vibeness/ui/primitives';
import { hostTransport, type HostRuntimeStatus } from '../host-transport';
import { WebsiteAccess } from './WebsiteAccess';

interface HostsPageProps {
  profiles: VibenessProfile[];
  activeProfileId: string;
  remoteHosts: RemoteHostConfig[];
  allHosts: RemoteHostConfig[];
  hostStatuses: Record<string, HostRuntimeStatus>;
  onHostsChanged: () => Promise<void> | void;
}

export function HostsPage({
  profiles,
  activeProfileId,
  allHosts,
  hostStatuses,
  onHostsChanged,
}: HostsPageProps) {
  const [addMode, setAddMode] = useState<'pair' | 'direct'>('pair');
  const [showAddForm, setShowAddForm] = useState(false);
  const [pairingToken, setPairingToken] = useState('');
  const [customName, setCustomName] = useState('');
  const [relayToken, setRelayToken] = useState('');
  const [directUrl, setDirectUrl] = useState('');
  const [directToken, setDirectToken] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Share This Machine (generate pairing token for local MacBook -> Mobile / other desktop)
  const [shareRelayUrl, setShareRelayUrl] = useState('');
  const [generatedToken, setGeneratedToken] = useState<string | null>(null);
  const [generatingShare, setGeneratingShare] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const activeProfile = profiles.find((p) => p.id === activeProfileId);

  const copyText = (text: string, id: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
  };

  const handleAddHost = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const payload =
        addMode === 'pair'
          ? {
              pairingToken: pairingToken.trim(),
              profileId: activeProfileId,
              name: customName.trim() || undefined,
              relayToken: relayToken.trim() || undefined,
            }
          : {
              directUrl: directUrl.trim(),
              directToken: directToken.trim(),
              profileId: activeProfileId,
              name: customName.trim() || undefined,
            };

      const res = await localApiFetch('/hosts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { ok: boolean; error?: string };
      if (!data.ok) {
        setError(data.error || 'Failed to add host');
        return;
      }
      setPairingToken('');
      setCustomName('');
      setRelayToken('');
      setDirectUrl('');
      setDirectToken('');
      setShowAddForm(false);
      await onHostsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleProfileAccess = async (host: RemoteHostConfig, profileId: string) => {
    const has = host.profileIds.includes(profileId);
    const next = has
      ? host.profileIds.filter((id) => id !== profileId)
      : [...host.profileIds, profileId];
    if (next.length === 0) return; // keep at least one profile attached
    await localApiFetch('/hosts', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: host.id, profileIds: next }),
    });
    await onHostsChanged();
  };

  const handleDeleteHost = async (host: RemoteHostConfig) => {
    await localApiFetch(`/hosts?id=${encodeURIComponent(host.id)}`, { method: 'DELETE' });
    await onHostsChanged();
  };

  const handleGenerateLocalPair = async () => {
    if (!shareRelayUrl.trim()) return;
    setGeneratingShare(true);
    setError(null);
    try {
      const res = await localApiFetch('/host/pair-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'relay', relayUrl: shareRelayUrl.trim() }),
      });
      const data = (await res.json()) as { ok: boolean; pairingToken?: string; error?: string };
      if (!data.ok || !data.pairingToken) {
        setError(data.error || 'Could not generate pairing token');
        return;
      }
      setGeneratedToken(data.pairingToken);
    } finally {
      setGeneratingShare(false);
    }
  };

  const renderStatusPill = (hostId: string) => {
    const st = hostStatuses[hostId];
    if (!st || st.state === 'connecting') {
      return (
        <span className="vn-host-status is-connecting">
          <Loader2 size={11} className="vn-spin" />
          Connecting
        </span>
      );
    }
    if (st.state === 'online') {
      return (
        <span className="vn-host-status is-online">
          <Wifi size={11} />
          Online{st.latencyMs ? ` · ${st.latencyMs}ms` : ''}
        </span>
      );
    }
    return (
      <span className="vn-host-status is-offline" title={st.error || 'Offline'}>
        <WifiOff size={11} />
        {st.state === 'error' ? 'Error' : 'Offline'}
      </span>
    );
  };

  return (
    <div className="vn-hosts-page">
      <div className="vn-hosts-header">
        <div>
          <h2 className="vn-hosts-title">Remote Hosts</h2>
          <p className="vn-hosts-subtitle">
            Connect dedicated servers, private corporate VPS machines (via E2EE Relay, no VPN
            required), or ephemeral containers. Access is isolated per profile.
          </p>
        </div>
        <Button
          variant="primary"
          size="sm"
          onClick={() => {
            setShowAddForm((v) => !v);
            setError(null);
          }}
        >
          <Plus size={14} />
          Add Host
        </Button>
      </div>

      {error && <div className="vn-hosts-error">{error}</div>}

      {showAddForm && (
        <Card className="vn-hosts-add-card">
          <div className="vn-hosts-add-tabs">
            <button
              type="button"
              className={`vn-hosts-tab ${addMode === 'pair' ? 'is-active' : ''}`}
              onClick={() => setAddMode('pair')}
            >
              <KeyRound size={13} />
              Pairing Token (E2EE Relay / Direct)
            </button>
            <button
              type="button"
              className={`vn-hosts-tab ${addMode === 'direct' ? 'is-active' : ''}`}
              onClick={() => setAddMode('direct')}
            >
              <Globe size={13} />
              Direct URL
            </button>
          </div>

          {addMode === 'pair' ? (
            <div className="vn-hosts-form-grid">
              <div className="vn-hosts-field">
                <label>Pairing Token (`vb1:...`)</label>
                <Input
                  value={pairingToken}
                  onChange={(e) => setPairingToken(e.target.value)}
                  placeholder="vb1:eyJ2IjoxLCJtb2RlIjoicmVsYXki..."
                  spellCheck={false}
                />
                <div className="vn-hosts-hint">
                  On your server, run <code>vibenessd pair --relay wss://your-relay.workers.dev</code>{' '}
                  and paste the token here.
                </div>
              </div>
              <div className="vn-hosts-field-row">
                <div className="vn-hosts-field">
                  <label>Display Name (optional)</label>
                  <Input
                    value={customName}
                    onChange={(e) => setCustomName(e.target.value)}
                    placeholder="e.g. build-server, corp-vps"
                  />
                </div>
                <div className="vn-hosts-field">
                  <label>Relay Access Token (optional, private relay)</label>
                  <Input
                    value={relayToken}
                    onChange={(e) => setRelayToken(e.target.value)}
                    placeholder="Only if your relay uses RELAY_AUTH_MODE=token"
                    type="password"
                  />
                </div>
              </div>
            </div>
          ) : (
            <div className="vn-hosts-form-grid">
              <div className="vn-hosts-field-row">
                <div className="vn-hosts-field">
                  <label>Host Name</label>
                  <Input
                    value={customName}
                    onChange={(e) => setCustomName(e.target.value)}
                    placeholder="build-server"
                  />
                </div>
                <div className="vn-hosts-field">
                  <label>Server URL</label>
                  <Input
                    value={directUrl}
                    onChange={(e) => setDirectUrl(e.target.value)}
                    placeholder="https://vibeness.example.com"
                  />
                </div>
              </div>
              <div className="vn-hosts-field">
                <label>Access Token</label>
                <Input
                  value={directToken}
                  onChange={(e) => setDirectToken(e.target.value)}
                  placeholder="vibenessd direct token"
                  type="password"
                />
              </div>
            </div>
          )}

          <div className="vn-hosts-form-footer">
            <span className="vn-hosts-profile-note">
              Will be attached to profile <strong>{activeProfile?.name || activeProfileId}</strong>
            </span>
            <div className="vn-hosts-form-actions">
              <Button variant="ghost" size="sm" onClick={() => setShowAddForm(false)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={
                  submitting ||
                  (addMode === 'pair' ? !pairingToken.trim() : !directUrl.trim())
                }
                onClick={() => void handleAddHost()}
              >
                {submitting ? <Loader2 size={13} className="vn-spin" /> : <Plus size={13} />}
                Connect Host
              </Button>
            </div>
          </div>
        </Card>
      )}

      {/* Host List */}
      <div className="vn-hosts-list">
        {/* Built-in Local Host */}
        <Card className="vn-host-card">
          <div className="vn-host-card-main">
            <div className="vn-host-icon is-local">
              <Laptop size={16} />
            </div>
            <div className="vn-host-meta">
              <div className="vn-host-name-row">
                <span className="vn-host-name">This Machine</span>
                <Badge variant="outline">Local</Badge>
                {renderStatusPill('local')}
              </div>
              <div className="vn-host-sub">
                Built-in local Vibeness runtime · available in all profiles
              </div>
            </div>
          </div>
        </Card>

        {/* Remote Hosts */}
        {allHosts.map((host) => {
          const st = hostStatuses[host.id];
          const isInCurrentProfile = host.profileIds.includes(activeProfileId);
          return (
            <Card
              key={host.id}
              className={`vn-host-card ${isInCurrentProfile ? '' : 'is-other-profile'}`}
            >
              <div className="vn-host-card-main">
                <div
                  className="vn-host-icon"
                  style={{
                    color: host.color || 'var(--accent)',
                    borderColor: `color-mix(in srgb, ${host.color || 'var(--accent)'} 35%, transparent)`,
                  }}
                >
                  <Server size={16} />
                </div>
                <div className="vn-host-meta">
                  <div className="vn-host-name-row">
                    <span className="vn-host-name">{host.name}</span>
                    <Badge variant="outline">
                      {host.transport === 'relay' ? (
                        <span className="vn-host-e2ee-tag">
                          <ShieldCheck size={11} /> E2EE Relay
                        </span>
                      ) : (
                        'Direct'
                      )}
                    </Badge>
                    {renderStatusPill(host.id)}
                  </div>
                  <div className="vn-host-sub">
                    <span>{host.transport === 'relay' ? host.relayUrl : host.directUrl}</span>
                    {host.platform && <span> · {host.platform}</span>}
                    {st?.error && st.state !== 'online' && (
                      <span className="vn-host-err-inline"> · {st.error}</span>
                    )}
                  </div>
                  {profiles.length > 1 && (
                    <div className="vn-host-profiles-row">
                      <span className="vn-host-profiles-label">Profiles:</span>
                      {profiles.map((p) => {
                        const checked = host.profileIds.includes(p.id);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            className={`vn-host-profile-chip ${checked ? 'is-active' : ''}`}
                            onClick={() => void handleToggleProfileAccess(host, p.id)}
                          >
                            <span
                              className="vn-host-profile-dot"
                              style={{ background: p.color }}
                            />
                            {p.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
                <div className="vn-host-actions">
                  <Button
                    variant="ghost"
                    size="sm"
                    title="Reconnect / Ping"
                    onClick={() => hostTransport.reconnectHost(host.id)}
                  >
                    <RefreshCw size={13} />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    title="Remove host"
                    onClick={() => void handleDeleteHost(host)}
                  >
                    <Trash2 size={13} />
                  </Button>
                </div>
              </div>
            </Card>
          );
        })}
      </div>

      <WebsiteAccess />

      {/* Share This Machine over E2EE Relay (for future mobile app / second computer) */}
      <Card className="vn-hosts-share-card">
        <div className="vn-hosts-share-head">
          <div className="vn-hosts-share-title">
            <ShieldCheck size={15} />
            <span>Expose This Machine via E2EE Relay</span>
          </div>
          <p className="vn-hosts-subtitle">
            Generate a pairing token for this computer so you can control its local sessions from
            another desktop or Vibeness Mobile.
          </p>
        </div>
        <div className="vn-hosts-share-row">
          <Input
            value={shareRelayUrl}
            onChange={(e) => setShareRelayUrl(e.target.value)}
            placeholder="wss://vibeness-relay.your-subdomain.workers.dev"
          />
          <Button
            variant="secondary"
            size="sm"
            disabled={generatingShare || !shareRelayUrl.trim()}
            onClick={() => void handleGenerateLocalPair()}
          >
            {generatingShare ? <Loader2 size={13} className="vn-spin" /> : <KeyRound size={13} />}
            Generate Pair Token
          </Button>
        </div>
        {generatedToken && (
          <div className="vn-hosts-token-box">
            <code>{generatedToken}</code>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => copyText(generatedToken, 'local-pair')}
            >
              {copiedId === 'local-pair' ? <Check size={13} /> : <Copy size={13} />}
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}
