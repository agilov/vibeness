import {
  ArrowLeft,
  ArrowUp,
  Check,
  Copy,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Sparkles,
  TerminalSquare,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CatalogHarnessSpec, CustomHarnessEntry } from '../../server/harnesses/store';
import type { ProviderStatus } from '../../server/types';
import { apiFetch } from '../api';
import { LiveClaudeSwitch } from './LiveClaudeSwitch';
import { HarnessThemePicker } from './HarnessThemePicker';
import { Badge, Button, Card, Input, Switch } from '@vibeness/ui/primitives';

interface HarnessesApiResponse {
  ok: boolean;
  active: ProviderStatus[];
  hiddenIds: string[];
  enabledCatalogIds: string[];
  custom: CustomHarnessEntry[];
  catalog: CatalogHarnessSpec[];
}

interface HarnessesPageProps {
  profileName: string;
  activeProviderId: string;
  /** Optional harness id to pre-select when opening the page */
  focusHarnessId?: string | null;
  /** When true, hides the Back button (initial zero-harness setup) */
  welcomeMode?: boolean;
  onBack?: () => void;
  onUseHarness: (providerId: string) => void;
  onRunInTerminal: (command: string) => void;
  onAskAgentAddHarness: (userRequest: string) => void;
  onChanged: () => void;
}

const BUILTIN_IDS = new Set(['claude', 'codex', 'agy']);

export function HarnessTileGlyph({ id, size = 16 }: { id: string; size?: number }) {
  if (id === 'claude') {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path
          d="M8 1.5v13M1.5 8h13M3.4 3.4l9.2 9.2M12.6 3.4l-9.2 9.2"
          stroke="var(--harness-claude)"
          strokeWidth="1.55"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  if (id === 'codex') {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="5.5" stroke="var(--harness-codex)" strokeWidth="1.5" />
        <circle cx="8" cy="8" r="2" fill="var(--harness-codex)" />
      </svg>
    );
  }
  if (id === 'agy' || id === 'gemini') {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path
          d="M8 1.5C8.5 5.4 10.6 7.5 14.5 8C10.6 8.5 8.5 10.6 8 14.5C7.5 10.6 5.4 8.5 1.5 8C5.4 7.5 7.5 5.4 8 1.5Z"
          fill="var(--harness-agy)"
        />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="3" y="3" width="10" height="10" rx="2.5" stroke="currentColor" strokeWidth="1.4" opacity="0.72" />
      <circle cx="8" cy="8" r="1.8" fill="currentColor" opacity="0.72" />
    </svg>
  );
}

type UnifiedTile =
  | { kind: 'active'; harness: ProviderStatus }
  | { kind: 'catalog'; spec: CatalogHarnessSpec };

export function HarnessesPage({
  profileName,
  activeProviderId,
  focusHarnessId = null,
  welcomeMode = false,
  onBack,
  onUseHarness,
  onRunInTerminal,
  onAskAgentAddHarness,
  onChanged,
}: HarnessesPageProps) {
  const [data, setData] = useState<HarnessesApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(focusHarnessId || activeProviderId || null);
  const [enablingId, setEnablingId] = useState<string | null>(null);
  const [installChoice, setInstallChoice] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; msg: string }>>({});
  const [agentPrompt, setAgentPrompt] = useState('');

  useEffect(() => {
    if (focusHarnessId) {
      setSelectedId(focusHarnessId);
    }
  }, [focusHarnessId]);

  const load = useCallback(
    async (refresh = false, notifyParent = false) => {
      try {
        const res = await apiFetch(refresh ? '/harnesses?refresh=1' : '/harnesses');
        if (res.ok) {
          const json = (await res.json()) as HarnessesApiResponse;
          setData((prev) => {
            const prevSig = prev?.active.map((p) => `${p.id}:${p.health}`).join('|');
            const nextSig = json.active.map((p) => `${p.id}:${p.health}`).join('|');
            if (notifyParent && prevSig && prevSig !== nextSig) {
              onChanged();
            }
            return json;
          });
        }
      } finally {
        setLoading(false);
      }
    },
    [onChanged],
  );

  useEffect(() => {
    void load(true, false);
  }, [load]);

  // Live poll every 2.5s so installing/logging in via terminal updates status automatically
  useEffect(() => {
    const timer = setInterval(() => {
      void load(true, true);
    }, 2500);
    return () => clearInterval(timer);
  }, [load]);

  const activeList = data?.active ?? [];
  const hiddenSet = new Set(data?.hiddenIds ?? []);
  const enabledCatalogSet = new Set(data?.enabledCatalogIds ?? []);
  const availableCatalog = (data?.catalog ?? []).filter((c) => !enabledCatalogSet.has(c.id));

  const tiles: UnifiedTile[] = useMemo(
    () => [
      ...activeList.map((harness): UnifiedTile => ({ kind: 'active', harness })),
      ...availableCatalog.map((spec): UnifiedTile => ({ kind: 'catalog', spec })),
    ],
    [activeList, availableCatalog],
  );

  const selectedTile = useMemo(() => {
    if (tiles.length === 0) return null;
    if (selectedId) {
      const found = tiles.find((t) => (t.kind === 'active' ? t.harness.id : t.spec.id) === selectedId);
      if (found) return found;
    }
    return tiles[0];
  }, [tiles, selectedId]);

  const handleEnableCatalog = async (id: string) => {
    setEnablingId(id);
    try {
      const res = await apiFetch('/harnesses/enable', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      if (res.ok) {
        setSelectedId(id);
        await load(true);
        onChanged();
      }
    } finally {
      setEnablingId(null);
    }
  };

  const handleToggleHidden = async (id: string, visible: boolean) => {
    const res = await apiFetch('/harnesses/toggle-hidden', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, hidden: !visible }),
    });
    if (res.ok) {
      await load(false);
      onChanged();
    }
  };

  const handleRemove = async (id: string) => {
    const res = await apiFetch('/harnesses/remove', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    if (res.ok) {
      await load(true);
      onChanged();
    }
  };

  const handleTest = async (id: string) => {
    setTestingId(id);
    setTestResults((prev) => ({ ...prev, [id]: { ok: true, msg: 'Testing ACP handshake…' } }));
    try {
      const res = await apiFetch('/harnesses/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      const out = (await res.json()) as {
        ok: boolean;
        modelsCount?: number;
        models?: string[];
        error?: string;
      };
      if (out.ok) {
        setTestResults((prev) => ({
          ...prev,
          [id]: {
            ok: true,
            msg:
              out.modelsCount && out.modelsCount > 0
                ? `Connected · ${out.modelsCount} models (${(out.models || []).slice(0, 3).join(', ')})`
                : 'Connected via ACP',
          },
        }));
      } else {
        setTestResults((prev) => ({
          ...prev,
          [id]: { ok: false, msg: out.error || 'Connection failed' },
        }));
      }
    } finally {
      setTestingId(null);
    }
  };

  const handleAskAgentSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = agentPrompt.trim();
    if (!text) return;
    setAgentPrompt('');
    onAskAgentAddHarness(text);
  };

  const copyCommand = (id: string, cmd: string) => {
    void navigator.clipboard?.writeText(cmd);
    setCopiedId(id);
    setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
  };

  const renderSelectedPanel = () => {
    if (!selectedTile) return null;

    if (selectedTile.kind === 'catalog') {
      const item = selectedTile.spec;
      return (
        <Card className="vn-hdetail-card">
          <div className="vn-hcard-top">
            <div className="vn-hcard-title-group">
              <HarnessTileGlyph id={item.id} size={17} />
              <span className="vn-hcard-name">{item.name}</span>
              <Badge variant="outline">Available</Badge>
            </div>
          </div>

          <div className="vn-hcard-sub">{item.subtitle}</div>
          {item.id === 'pi' && (
            <div className="vn-hcard-detail">
              Pi is multi-provider: its models come from accounts connected via <code>pi</code> →{' '}
              <code>/login</code> or shell API keys.
            </div>
          )}

          <div className="vn-hcard-actions">
            <Button
              variant="primary"
              size="sm"
              disabled={enablingId === item.id}
              onClick={() => void handleEnableCatalog(item.id)}
            >
              {enablingId === item.id ? (
                <Loader2 size={12} className="vn-hm-spin" />
              ) : (
                <Plus size={12} />
              )}
              <span>Add {item.name}</span>
            </Button>
          </div>
        </Card>
      );
    }

    const h = selectedTile.harness;
    const isHidden = hiddenSet.has(h.id);
    const isBuiltin = BUILTIN_IDS.has(h.id);
    const installOpts =
      h.installOptions && h.installOptions.length > 0
        ? h.installOptions
        : [{ id: 'default', label: 'Install', command: h.installCommand }];
    const selectedInstallId = installChoice[h.id] || installOpts[0].id;
    const selectedInstall = installOpts.find((o) => o.id === selectedInstallId) ?? installOpts[0];
    const testRes = testResults[h.id];

    return (
      <Card className="vn-hdetail-card">
        <div className="vn-hcard-top">
          <div className="vn-hcard-title-group">
            <HarnessTileGlyph id={h.id} size={17} />
            <span className="vn-hcard-name">{h.name}</span>
            <Badge
              variant={
                h.health === 'ready'
                  ? 'success'
                  : h.health === 'not_logged_in'
                    ? 'warning'
                    : 'outline'
              }
            >
              {h.health === 'ready'
                ? h.accountLabel || 'Ready'
                : h.health === 'not_logged_in'
                  ? 'Sign in required'
                  : 'Not installed'}
            </Badge>
            {h.id === activeProviderId && h.health === 'ready' && (
              <Badge variant="accent">Active</Badge>
            )}
          </div>

          <div className="vn-hcard-right">
            {!isBuiltin && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void handleRemove(h.id)}
                title="Remove harness"
              >
                <Trash2 size={12} />
              </Button>
            )}
            <div className="vn-hcard-toggle" title="Show in harness dropdown">
              <span>Visible</span>
              <Switch
                checked={!isHidden}
                onCheckedChange={(v) => void handleToggleHidden(h.id, v)}
                aria-label={`Show ${h.name} in picker`}
              />
            </div>
          </div>
        </div>

        <div className="vn-hcard-sub">
          {h.subtitle}
          {h.version && ` · ${h.version}`}
        </div>

        {h.id === 'pi' && (
          <div className="vn-hcard-detail">
            Pi is multi-provider: its models come from accounts connected via <code>pi</code> →{' '}
            <code>/login</code> (Claude, ChatGPT, Copilot, Gemini) or shell API keys (
            <code>ANTHROPIC_API_KEY</code>, <code>OPENAI_API_KEY</code>, <code>GEMINI_API_KEY</code>).
          </div>
        )}
        {h.detail && h.health !== 'ready' && h.id !== 'pi' && (
          <div className="vn-hcard-detail">{h.detail}</div>
        )}

        {/* Step-by-step setup guidance when not ready */}
        {h.health !== 'ready' && (
          <div className="vn-hcard-steps">
            <div className="vn-hcard-step" data-done={h.installed} data-active={!h.installed}>
              <span className="vn-step-num">{h.installed ? <Check size={11} /> : '1'}</span>
              <span>Install {h.name} CLI</span>
            </div>
            <div className="vn-hcard-step" data-active={h.installed && !h.loggedIn}>
              <span className="vn-step-num">2</span>
              <span>
                {h.id === 'pi'
                  ? 'Open Pi in Terminal, type /login, and connect a provider'
                  : `Sign in to ${h.name} for profile "${profileName}"`}
              </span>
            </div>
            <div className="vn-hcard-step">
              <span className="vn-step-num">3</span>
              <span>Vibeness detects sign-in automatically — ready to chat</span>
            </div>
          </div>
        )}

        {/* Not installed */}
        {h.health === 'not_installed' && selectedInstall?.command && (
          <div className="vn-hcard-setup-box">
            {installOpts.length > 1 && (
              <div className="vn-ds-seg">
                {installOpts.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className="vn-ds-seg-btn"
                    data-active={opt.id === selectedInstall.id}
                    onClick={() => setInstallChoice((prev) => ({ ...prev, [h.id]: opt.id }))}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
            <div className="vn-hcard-cmd-row">
              <code>{selectedInstall.command}</code>
              <button
                type="button"
                className="vn-term-icon-btn"
                onClick={() => copyCommand(h.id, selectedInstall.command)}
                title="Copy command"
              >
                {copiedId === h.id ? <Check size={12} /> : <Copy size={12} />}
              </button>
            </div>
            <div className="vn-ds-demo-row">
              <Button
                variant="primary"
                size="sm"
                onClick={() => onRunInTerminal(selectedInstall.command)}
              >
                <TerminalSquare size={12} />
                <span>Install in Terminal</span>
              </Button>
            </div>
          </div>
        )}

        {/* Not logged in */}
        {h.health === 'not_logged_in' && (
          <div className="vn-hcard-setup-box">
            <div className="vn-hcard-cmd-row">
              <code>{h.id === 'pi' ? 'pi   # then type /login inside Pi' : h.loginCommand}</code>
              <button
                type="button"
                className="vn-term-icon-btn"
                onClick={() => copyCommand(`${h.id}-login`, h.loginCommand)}
                title="Copy login command"
              >
                {copiedId === `${h.id}-login` ? <Check size={12} /> : <Copy size={12} />}
              </button>
            </div>
            <div className="vn-ds-demo-row">
              <Button
                variant="primary"
                size="sm"
                onClick={() => onRunInTerminal(h.loginCommand)}
              >
                <TerminalSquare size={12} />
                <span>{h.id === 'pi' ? 'Open Pi in Terminal' : 'Sign in in Terminal'}</span>
              </Button>
              <span className="vn-hcard-auto-hint">Waiting for sign-in… updates automatically</span>
            </div>
          </div>
        )}

        {/* Ready */}
        {h.health === 'ready' && (
          <div className="vn-hcard-actions">
            {h.id !== activeProviderId && (
              <Button variant="primary" size="sm" onClick={() => onUseHarness(h.id)}>
                <span>Use {h.name}</span>
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              disabled={testingId === h.id}
              onClick={() => void handleTest(h.id)}
            >
              {testingId === h.id ? (
                <Loader2 size={12} className="vn-hm-spin" />
              ) : (
                <Play size={12} />
              )}
              <span>Test &amp; refresh models</span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onRunInTerminal(h.loginCommand)}
            >
              <TerminalSquare size={12} />
              <span>{h.id === 'pi' ? 'Providers (pi /login)' : 'Terminal'}</span>
            </Button>
          </div>
        )}

        {testRes && (
          <div className="vn-hcard-test-res" data-ok={testRes.ok}>
            {testRes.msg}
          </div>
        )}

        {h.id === 'claude' && h.health === 'ready' && <LiveClaudeSwitch />}
        <HarnessThemePicker harnessId={h.id} name={h.name} />
      </Card>
    );
  };

  return (
    <div className="vn-harnesses-wrap">
      <div className="vn-harnesses-container">
        <div className="vn-harnesses-head">
          <div className="vn-harnesses-head-left">
            {!welcomeMode && onBack && (
              <button type="button" className="vc-back-btn" onClick={onBack}>
                <ArrowLeft size={13} />
                <span>Back</span>
              </button>
            )}
            <div>
              <h1>{welcomeMode ? 'Set up a local CLI harness' : 'Harnesses'}</h1>
              <p className="vn-harnesses-sub">
                Select a harness to configure for profile <strong>{profileName}</strong>.
              </p>
            </div>
          </div>
          <Button variant="ghost" size="sm" onClick={() => void load(true)} disabled={loading}>
            <RefreshCw size={12} className={loading ? 'vn-hm-spin' : undefined} />
            <span>Refresh</span>
          </Button>
        </div>

        {/* ─── 1. Compact Harness Tiles Grid ─── */}
        <div className="vn-htiles-grid" role="listbox" aria-label="Available harnesses">
          {tiles.map((tile) => {
            const id = tile.kind === 'active' ? tile.harness.id : tile.spec.id;
            const name = tile.kind === 'active' ? tile.harness.name : tile.spec.name;
            const isSelected =
              selectedTile !== null &&
              (selectedTile.kind === 'active' ? selectedTile.harness.id : selectedTile.spec.id) === id;
            const isHidden = tile.kind === 'active' && hiddenSet.has(id);

            let stateText = 'Add';
            let stateTone: 'ready' | 'active' | 'warn' | 'muted' = 'muted';

            if (tile.kind === 'active') {
              const h = tile.harness;
              if (h.health === 'ready') {
                if (h.id === activeProviderId) {
                  stateText = 'Active';
                  stateTone = 'active';
                } else {
                  stateText = 'Ready';
                  stateTone = 'ready';
                }
              } else if (h.health === 'not_logged_in') {
                stateText = 'Sign in';
                stateTone = 'warn';
              } else {
                stateText = 'Install';
                stateTone = 'muted';
              }
            }

            return (
              <button
                key={id}
                type="button"
                role="option"
                aria-selected={isSelected}
                className="vn-htile"
                data-selected={isSelected}
                data-hidden={isHidden}
                onClick={() => setSelectedId(id)}
              >
                <div className="vn-htile-top">
                  <HarnessTileGlyph id={id} size={15} />
                  <span className="vn-htile-name">{name}</span>
                </div>
                <div className="vn-htile-state" data-tone={stateTone}>
                  {tile.kind === 'catalog' ? (
                    <Plus size={10} />
                  ) : (
                    <span className="vn-htile-dot" aria-hidden="true" />
                  )}
                  <span>{stateText}</span>
                  {isHidden && <span className="vn-htile-hidden-tag">· Hidden</span>}
                </div>
              </button>
            );
          })}
        </div>

        {/* ─── 2. Single Selected Harness Configuration Panel ─── */}
        {renderSelectedPanel()}

        {/* ─── 3. Add any other harness via AI agent ─── */}
        <section className="vn-ds-section">
          <div className="vn-ds-section-head">
            <h3>Add another harness</h3>
            <span>Tell your agent which CLI harness to integrate</span>
          </div>
          <form className="dt-composer dt-composer-docked vn-agent-add-box" onSubmit={handleAskAgentSubmit}>
            <span className="dt-xhair dt-xhair-top" aria-hidden="true" />
            <span className="dt-xhair dt-xhair-bottom" aria-hidden="true" />
            <div className="vn-composer-single-row">
              <Sparkles size={14} className="vn-ds-accent-icon" style={{ marginTop: 0 }} />
              <Input
                className="vn-agent-add-input"
                value={agentPrompt}
                onChange={(e) => setAgentPrompt(e.target.value)}
                placeholder="Tell your agent which harness to add (e.g. Aider, Cursor CLI, or a custom local agent)…"
              />
              <Button
                type="submit"
                variant="primary"
                size="icon"
                disabled={!agentPrompt.trim()}
                title="Ask agent to add this harness"
              >
                <ArrowUp size={14} />
              </Button>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}
