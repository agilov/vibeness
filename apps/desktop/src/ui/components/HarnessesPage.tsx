import { Check, ChevronRight, Copy, FolderOpen, Plus, RefreshCw, TerminalSquare } from 'lucide-react';
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { CatalogHarnessSpec, CustomHarnessEntry } from '../../server/harnesses/store';
import type { ConfigFolder } from '../../server/profiles';
import type { ProviderHealth, ProviderStatus } from '../../server/types';
import { apiFetch } from '../api';
import { LiveClaudeSwitch } from './LiveClaudeSwitch';
import { Badge, Button, Switch } from '@vibeness/ui/primitives';

interface HarnessesApiResponse {
  active: ProviderStatus[];
  hiddenIds: string[];
  enabledCatalogIds: string[];
  custom: CustomHarnessEntry[];
  catalog: CatalogHarnessSpec[];
  /** Null for a harness whose folder cannot be moved. */
  configFolders: Record<string, ConfigFolder | null>;
  homeDir: string;
}

interface HarnessesPageProps {
  profileName: string;
  activeProviderId: string;
  /** The row that shows its settings. */
  openId: string | null;
  onOpen: (id: string | null) => void;
  onUseHarness: (providerId: string) => void;
  onRunInTerminal: (command: string) => void;
  onAddHarness: () => void;
  onChanged: () => void;
}

const BUILTIN_IDS = new Set(['claude', 'codex', 'agy']);

const STATUS: Record<ProviderHealth, { text: string; tone: string }> = {
  ready: { text: 'Connected', tone: 'ready' },
  not_logged_in: { text: 'Sign in required', tone: 'warn' },
  not_installed: { text: 'Not installed', tone: 'muted' },
};

/** The commands that leave an account; everything else signs out in its own way. */
const SIGN_OUT: Record<string, string> = {
  claude: 'claude auth logout',
  codex: 'codex logout',
  agy: 'agy logout',
};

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

async function post(route: string, body: object): Promise<Response> {
  const res = await apiFetch(route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const { error } = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(error ?? 'That did not work. Try again.');
  }
  return res;
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function HarnessesPage({
  profileName,
  activeProviderId,
  openId,
  onOpen,
  onUseHarness,
  onRunInTerminal,
  onAddHarness,
  onChanged,
}: HarnessesPageProps) {
  const [data, setData] = useState<HarnessesApiResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const lastStatus = useRef<string | undefined>(undefined);
  const request = useRef(0);

  const load = useCallback(async (refresh = false) => {
    const id = ++request.current;
    try {
      const res = await apiFetch(refresh ? '/harnesses?refresh=1' : '/harnesses');
      if (!res.ok) throw new Error('Could not load harnesses.');
      const next = await res.json() as HarnessesApiResponse;
      if (id !== request.current) return;
      const status = JSON.stringify(next.active.map((p) => [p.id, p.health, p.accountLabel]));
      if (lastStatus.current && lastStatus.current !== status) onChanged();
      lastStatus.current = status;
      setData(next);
      setError(null);
    } catch (err) {
      if (id === request.current) setError(messageOf(err));
    }
  }, [onChanged]);

  useEffect(() => {
    void load(true);
    return () => { request.current++; };
  }, [load]);

  const open = data?.active.find((h) => h.id === openId);
  const waiting = open !== undefined && open.health !== 'ready';
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void load(true), 4000);
    return () => clearInterval(timer);
  }, [load, waiting]);

  // Whoever comes from a new chat lands on the open row, however long the table is.
  const loaded = data !== null;
  const openRow = useRef<HTMLTableRowElement>(null);
  useEffect(() => {
    if (loaded) openRow.current?.scrollIntoView({ block: 'nearest' });
  }, [loaded, openId]);

  /** Changes something and shows the result; what went wrong is said above the table. */
  const change = async (route: string, body: object) => {
    try {
      await post(route, body);
      await load(true);
      onChanged();
    } catch (err) {
      setError(messageOf(err));
    }
  };

  const enabled = new Set(data?.enabledCatalogIds);
  const available = data?.catalog.filter((c) => !enabled.has(c.id)) ?? [];

  const row = (
    { id, name, status, account, version }: {
      id: string; name: string; status: { text: string; tone: string }; account?: string; version?: string;
    },
    visible: ReactNode,
    settings: ReactNode,
  ) => {
    const isOpen = openId === id;
    const toggle = () => onOpen(isOpen ? null : id);
    return (
      <Fragment key={id}>
        <tr className="vn-hrow" data-open={isOpen} onClick={toggle}>
          <td className="vn-hrow-logo"><HarnessTileGlyph id={id} size={16} /></td>
          <td>
            <span className="vn-hrow-name">
              <button
                type="button"
                aria-expanded={isOpen}
                aria-controls={isOpen ? `vn-harness-${id}` : undefined}
                onClick={(e) => {
                  e.stopPropagation();
                  toggle();
                }}
              >
                {name}
              </button>
              {id === activeProviderId && <Badge variant="accent">Active</Badge>}
            </span>
          </td>
          <td>
            <span className="vn-hrow-status" data-tone={status.tone}>{status.text}</span>
          </td>
          <td className="vn-hrow-account" title={account}>{account}</td>
          <td className="vn-hrow-version" title={version}>{version}</td>
          <td className="vn-hrow-visible" onClick={(e) => e.stopPropagation()}>{visible}</td>
          <td className="vn-hrow-chevron"><ChevronRight size={14} aria-hidden="true" /></td>
        </tr>
        {isOpen && (
          <tr className="vn-hrow-settings" id={`vn-harness-${id}`} ref={openRow}>
            <td />
            <td colSpan={6}>{settings}</td>
          </tr>
        )}
      </Fragment>
    );
  };

  return (
    <div className="vn-harnesses-wrap">
      <div className="vn-harnesses-container">
        <div className="vn-harnesses-head">
          <div>
            <h1>Harnesses</h1>
            <p className="vn-harnesses-sub">Agents of the profile <strong>{profileName}</strong></p>
          </div>
          <Button variant="outline" size="sm" onClick={onAddHarness}>
            <Plus size={14} /> Add your own
          </Button>
        </div>
        {error && (
          <p className="vn-harnesses-error" role="alert">
            <span>{error}</span>
            <Button variant="ghost" size="sm" onClick={() => void load(true)}>
              <RefreshCw size={12} /> Refresh
            </Button>
          </p>
        )}
        {!data ? !error && <p className="vn-harnesses-sub" role="status">Loading harnesses…</p> : (
          <table className="vn-htable" aria-label="Harnesses">
            <thead>
              <tr>
                <th className="vn-hrow-logo" aria-label="Logo" />
                <th>Name</th>
                <th className="vn-hcol-status">Status</th>
                <th className="vn-hrow-account">Account</th>
                <th className="vn-hrow-version">Version</th>
                <th className="vn-hrow-visible" title="Shown when you choose a harness for a chat">In menu</th>
                <th className="vn-hrow-chevron" aria-label="Settings" />
              </tr>
            </thead>
            <tbody>
              {data.active.map((h) =>
                row(
                  { id: h.id, name: h.name, status: STATUS[h.health], account: h.accountLabel, version: h.version },
                  <Switch
                    checked={!data.hiddenIds.includes(h.id)}
                    onCheckedChange={(on) => void change('/harnesses/toggle-hidden', { id: h.id, hidden: !on })}
                    aria-label={`Show ${h.name} in the menu`}
                  />,
                  <HarnessSettings
                    harness={h}
                    active={h.id === activeProviderId}
                    folder={data.configFolders[h.id] ?? null}
                    homeDir={data.homeDir}
                    onChange={change}
                    onReload={() => load(true)}
                    onUse={() => onUseHarness(h.id)}
                    onRunInTerminal={onRunInTerminal}
                  />,
                ),
              )}
            </tbody>
            {available.length > 0 && (
              <tbody>
                <tr className="vn-hgroup"><th colSpan={7} scope="rowgroup">More harnesses</th></tr>
                {available.map((c) =>
                  row(
                    { id: c.id, name: c.name, status: { text: 'Not added', tone: 'muted' } },
                    null,
                    <NextStep text={c.subtitle}>
                      <AddButton name={c.name} onAdd={() => change('/harnesses/enable', { id: c.id })} />
                    </NextStep>,
                  ),
                )}
              </tbody>
            )}
          </table>
        )}
      </div>
    </div>
  );
}

function AddButton({ name, onAdd }: { name: string; onAdd: () => Promise<void> }) {
  const [adding, setAdding] = useState(false);
  return (
    <Button
      variant="primary"
      size="sm"
      loading={adding}
      onClick={() => {
        setAdding(true);
        void onAdd().finally(() => setAdding(false));
      }}
    >
      Add {name}
    </Button>
  );
}

function NextStep({ text, children }: { text: string; children: ReactNode }) {
  return (
    <div className="vn-hstep">
      <p>{text}</p>
      {children}
    </div>
  );
}

function Command({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="vn-hcommand">
      <code>{command}</code>
      <button
        type="button"
        className="vn-term-icon-btn"
        title="Copy command"
        aria-label="Copy command"
        onClick={() => {
          void navigator.clipboard?.writeText(command);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? <Check size={12} /> : <Copy size={12} />}
      </button>
    </span>
  );
}

function Setting({ name, value, title, hint, children }: {
  name: string;
  value: ReactNode;
  title?: string;
  hint?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="vn-hsetting" role="group" aria-label={name}>
      <span className="vn-hsetting-name">{name}</span>
      <span className="vn-hsetting-value" title={title}>{value}</span>
      <span className="vn-hsetting-actions">{children}</span>
      {hint && <div className="vn-hsetting-hint">{hint}</div>}
    </div>
  );
}

function HarnessSettings({ harness: h, active, folder, homeDir, onChange, onReload, onUse, onRunInTerminal }: {
  harness: ProviderStatus;
  active: boolean;
  folder: ConfigFolder | null;
  homeDir: string;
  onChange: (route: string, body: object) => Promise<void>;
  onReload: () => Promise<void>;
  onUse: () => void;
  onRunInTerminal: (command: string) => void;
}) {
  const installs = h.installOptions?.length ? h.installOptions : [{ id: 'default', label: 'Install', command: h.installCommand }];
  const [installId, setInstallId] = useState(installs[0].id);
  const install = installs.find((o) => o.id === installId) ?? installs[0];
  const [switching, setSwitching] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [test, setTest] = useState<{ running: boolean; ok: boolean; text: string } | null>(null);
  const ready = h.health === 'ready';
  const path = folder?.path;
  const shownPath = path && homeDir && path.startsWith(homeDir + '/') ? `~${path.slice(homeDir.length)}` : path;

  const chooseFolder = async () => {
    setChoosing(true);
    try {
      const res = await post('/pick-directory', { defaultPath: path ?? undefined, hidden: true });
      const picked = (await res.json()) as { ok: boolean; path?: string };
      if (picked.ok && picked.path) await onChange('/harnesses/config-folder', { id: h.id, path: picked.path });
    } catch {
      // No dialog, no change.
    } finally {
      setChoosing(false);
    }
  };

  const runTest = async () => {
    setTest({ running: true, ok: true, text: 'Connecting…' });
    try {
      const out = (await (await post('/harnesses/test', { id: h.id })).json()) as {
        ok: boolean; modelsCount?: number; error?: string;
      };
      const models = out.modelsCount ? `Works · ${out.modelsCount} models` : 'Works';
      setTest({ running: false, ok: out.ok, text: out.ok ? models : out.error || 'Could not connect' });
      if (out.ok) await onReload();
    } catch (err) {
      setTest({ running: false, ok: false, text: messageOf(err) });
    }
  };

  return (
    <div className="vn-hsettings">
      {h.health === 'not_installed' && install.command && (
        <NextStep text={`Install ${h.name}. The table notices when it is there.`}>
          {installs.length > 1 && (
            <div className="vn-ds-seg">
              {installs.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  className="vn-ds-seg-btn"
                  data-active={o.id === install.id}
                  onClick={() => setInstallId(o.id)}
                >
                  {o.label}
                </button>
              ))}
            </div>
          )}
          <Command command={install.command} />
          <Button variant="primary" size="sm" onClick={() => onRunInTerminal(install.command)}>
            <TerminalSquare size={12} /> Install in Terminal
          </Button>
        </NextStep>
      )}
      {h.health === 'not_logged_in' && (
        <NextStep
          text={h.id === 'pi'
            ? 'Open Pi, type /login and connect a provider. An API key in your shell works, too.'
            : `Sign in to ${h.name}. The table notices when you are done.`}
        >
          <Command command={h.loginCommand} />
          <Button variant="primary" size="sm" onClick={() => onRunInTerminal(h.loginCommand)}>
            <TerminalSquare size={12} /> {h.id === 'pi' ? 'Open Pi in Terminal' : 'Sign in in Terminal'}
          </Button>
        </NextStep>
      )}

      {ready && h.loginCommand && (
        <Setting
          name="Account"
          value={h.accountLabel ?? 'Signed in'}
          title={h.accountLabel}
          hint={switching && (
            <>
              In the terminal, {h.id === 'pi' ? (
                <>open <code>pi</code> and use <code>/logout</code>, then <code>/login</code>.</>
              ) : SIGN_OUT[h.id] ? (
                <>run <code>{SIGN_OUT[h.id]}</code>, then <code>{h.loginCommand}</code>.</>
              ) : (
                <>sign out in {h.name}, then run <code>{h.loginCommand}</code>.</>
              )}{' '}
              New chats use the new account.{' '}
              <Button variant="link" size="sm" onClick={() => onRunInTerminal('')}>Open terminal</Button>
            </>
          )}
        >
          <Button variant="outline" size="sm" aria-expanded={switching} onClick={() => setSwitching(!switching)}>
            Switch account…
          </Button>
        </Setting>
      )}
      {folder && (
        <Setting
          name="Config folder"
          value={shownPath ? <code>{shownPath}</code> : 'Default'}
          title={path ?? undefined}
          hint="Login, settings and history. Another folder can mean another account."
        >
          {folder.custom && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void onChange('/harnesses/config-folder', { id: h.id, path: null })}
            >
              Reset to default
            </Button>
          )}
          <Button variant="outline" size="sm" loading={choosing} onClick={() => void chooseFolder()}>
            {!choosing && <FolderOpen size={12} />} Choose…
          </Button>
        </Setting>
      )}
      {ready && (
        <Setting
          name="Connection"
          value={test ? <span role="status" data-ok={test.ok}>{test.text}</span> : h.subtitle}
          title={test?.text}
        >
          <Button variant="outline" size="sm" loading={test?.running} onClick={() => void runTest()}>
            Test &amp; refresh models
          </Button>
        </Setting>
      )}
      {h.id === 'claude' && ready && <LiveClaudeSwitch />}

      {((ready && !active) || !BUILTIN_IDS.has(h.id)) && (
        <div className="vn-hsettings-foot">
          {ready && !active && <Button variant="primary" size="sm" onClick={onUse}>Use {h.name}</Button>}
          {!BUILTIN_IDS.has(h.id) && (
            <Button variant="ghost" size="sm" onClick={() => void onChange('/harnesses/remove', { id: h.id })}>
              Remove
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
