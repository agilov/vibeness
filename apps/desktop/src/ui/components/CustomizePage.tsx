import {
  ArrowLeft,
  Check,
  ChevronRight,
  Circle,
  FileCode,
  GitBranch,
  Import,
  Loader2,
  Moon,
  Palette,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  Shield,
  Sparkles,
  Sun,
  Terminal,
  Wrench,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { RemoteHostConfig } from '../../server/hosts';
import type { VibenessProfile } from '../../server/profiles';
import type { SelfUpdateStatus } from '../../server/self-update';
import type { ThreadSummary } from '../../server/types';
import { apiFetch } from '../api';
import type { HostRuntimeStatus } from '../host-transport';
import { HostsPage } from './HostsPage';
import { ImportCliPage } from './ImportCliPage';
import {
  Accordion,
  Alert,
  Avatar,
  Badge,
  Breadcrumb,
  Button,
  Card,
  Checkbox,
  DialogDemo,
  Input,
  Kbd,
  PopoverDemo,
  Progress,
  RadioGroup,
  Select,
  Separator,
  Skeleton,
  Slider,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  TooltipDemo,
} from '@vibeness/ui/primitives';
import {
  DEFAULT_DESIGN_THEME,
  SURFACE_PRESETS,
  applyDesignTheme,
  loadDesignTheme,
  saveDesignTheme,
  type DensityOption,
  type DesignSystemTheme,
  type FadeIntensityOption,
  type ThemeMode,
} from '@vibeness/ui/theme';

interface CustomizePageProps {
  initialSection?: CustomizeSection;
  profiles?: VibenessProfile[];
  activeProfileId?: string;
  remoteHosts?: RemoteHostConfig[];
  allHosts?: RemoteHostConfig[];
  hostStatuses?: Record<string, HostRuntimeStatus>;
  onHostsChanged?: () => Promise<void> | void;
  onImportedSessions?: (opts: {
    hostId: string;
    threads: ThreadSummary[];
    activeThreadId?: string | null;
    closePage?: boolean;
  }) => void;
  onBack: () => void;
  onCustomizeApp: (repoRoot: string, prompt?: string) => void;
  onAgentMerge: (repoRoot: string, prompt: string) => void;
}

export type CustomizeSection = 'design-system' | 'hosts' | 'import-sessions' | 'git-updates';

export function CustomizePage({
  initialSection = 'design-system',
  profiles = [],
  activeProfileId = 'default',
  remoteHosts = [],
  allHosts = [],
  hostStatuses = {},
  onHostsChanged = () => {},
  onImportedSessions = () => {},
  onBack,
  onCustomizeApp,
  onAgentMerge,
}: CustomizePageProps) {
  const [section, setSection] = useState<CustomizeSection>(initialSection);
  const [theme, setTheme] = useState<DesignSystemTheme>(loadDesignTheme);

  // Interactive showcase demo state
  const [demoSwitchA, setDemoSwitchA] = useState(true);
  const [demoSwitchB, setDemoSwitchB] = useState(false);
  const [demoCheckA, setDemoCheckA] = useState(true);
  const [demoCheckB, setDemoCheckB] = useState(false);
  const [demoRadio, setDemoRadio] = useState('auto');
  const [demoSlider, setDemoSlider] = useState(64);
  const [demoSelect, setDemoSelect] = useState('claude');
  const [demoTab, setDemoTab] = useState('overview');
  const [demoChips, setDemoChips] = useState(['src/App.tsx', 'styles.css', 'theme.ts']);

  // Git & Self-update state
  const [repoStatus, setSelfUpdateStatus] = useState<SelfUpdateStatus | null>(null);
  const [repoLoading, setRepoLoading] = useState(false);
  const [repoBusy, setRepoBusy] = useState<string | null>(null);
  const [repoMsg, setRepoMsg] = useState<string | null>(null);

  const updateTheme = (patch: Partial<DesignSystemTheme>) => {
    setTheme((prev) => {
      const next = { ...prev, ...patch };
      applyDesignTheme(next);
      saveDesignTheme(next);
      return next;
    });
  };

  const handleModeChange = (mode: ThemeMode) => {
    const firstSurface = SURFACE_PRESETS.find((s) => s.mode === mode)?.id ?? 'obsidian';
    updateTheme({ mode, surface: firstSurface });
  };

  const resetTheme = () => {
    setTheme(DEFAULT_DESIGN_THEME);
    applyDesignTheme(DEFAULT_DESIGN_THEME);
    saveDesignTheme(DEFAULT_DESIGN_THEME);
  };

  const loadSelfUpdateStatus = useCallback(async (fetchRemote = false) => {
    setRepoLoading(true);
    setRepoMsg(null);
    try {
      const res = await apiFetch(
        fetchRemote ? '/self-update/check' : '/self-update/status',
        fetchRemote ? { method: 'POST' } : undefined,
      );
      if (res.ok) {
        const data = (await res.json()) as { status?: SelfUpdateStatus };
        if (data.status) setSelfUpdateStatus(data.status);
      }
    } finally {
      setRepoLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSelfUpdateStatus(false);
  }, [loadSelfUpdateStatus]);

  const handlePrepareBranch = async () => {
    setRepoBusy('branch');
    setRepoMsg(null);
    try {
      const res = await apiFetch('/self-update/prepare-branch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ branch: 'custom' }),
      });
      const data = (await res.json()) as { ok: boolean; error?: string; status?: SelfUpdateStatus };
      if (data.status) setSelfUpdateStatus(data.status);
      setRepoMsg(data.ok ? 'Switched to custom branch.' : data.error || 'Failed to switch branch');
    } finally {
      setRepoBusy(null);
    }
  };

  const handleStartAgentMerge = async () => {
    setRepoBusy('merge');
    try {
      const res = await apiFetch('/self-update/agent-merge-prompt', { method: 'POST' });
      const data = (await res.json()) as { ok: boolean; prompt?: string; status?: SelfUpdateStatus };
      if (data.ok && data.prompt && data.status?.repoRoot) {
        onAgentMerge(data.status.repoRoot, data.prompt);
      }
    } finally {
      setRepoBusy(null);
    }
  };

  const visibleSurfaces = SURFACE_PRESETS.filter((s) => s.mode === theme.mode);

  return (
    <div className="vn-customize-shell">
      {/* Unified Header above both menu and content */}
      <div className="vn-customize-topbar">
        <button type="button" className="vc-back-btn" onClick={onBack}>
          <ArrowLeft size={13} />
          <span>Back</span>
        </button>
        <h1 className="vn-customize-nav-title">Customize</h1>
      </div>

      <div className="vn-customize-body">
      {/* Left Settings Navigation Menu */}
      <aside className="vn-customize-nav" aria-label="Customize settings menu">
        <nav className="vn-customize-menu">
          <button
            type="button"
            className="vn-customize-menu-item"
            data-active={section === 'design-system'}
            onClick={() => setSection('design-system')}
          >
            <Palette size={14} />
            <span>Design System</span>
          </button>
          <button
            type="button"
            className="vn-customize-menu-item"
            data-active={section === 'hosts'}
            onClick={() => setSection('hosts')}
          >
            <Server size={14} />
            <span>Remote Hosts</span>
          </button>
          <button
            type="button"
            className="vn-customize-menu-item"
            data-active={section === 'import-sessions'}
            onClick={() => setSection('import-sessions')}
          >
            <Import size={14} />
            <span>Import Sessions</span>
          </button>
          <button
            type="button"
            className="vn-customize-menu-item"
            data-active={section === 'git-updates'}
            onClick={() => setSection('git-updates')}
          >
            <GitBranch size={14} />
            <span>Git &amp; Updates</span>
          </button>
        </nav>
      </aside>

      {/* Right Scrollable Content */}
      <div className="vn-customize-content">
        {section === 'hosts' ? (
          <HostsPage
            profiles={profiles}
            activeProfileId={activeProfileId}
            remoteHosts={remoteHosts}
            allHosts={allHosts}
            hostStatuses={hostStatuses}
            onHostsChanged={onHostsChanged}
          />
        ) : section === 'import-sessions' ? (
          <ImportCliPage
            profileName={profiles.find((p) => p.id === activeProfileId)?.name || 'Personal'}
            hosts={[
              { id: 'local', name: 'Local', online: true },
              ...remoteHosts.map((h) => ({
                id: h.id,
                name: h.name,
                online: hostStatuses[h.id]?.state === 'online',
              })),
            ]}
            onImported={onImportedSessions}
          />
        ) : section === 'design-system' ? (
          <div className="vn-ds-flow">
            <div className="vn-hosts-header">
              <div>
                <h2 className="vn-hosts-title">Design System</h2>
                <p className="vn-hosts-subtitle">
                  Appearance, geometry, and spacing tokens applied across the workspace. Accent
                  color follows your active profile.
                </p>
              </div>
              <div className="vn-ds-head-actions">
                <Button variant="ghost" size="sm" onClick={resetTheme}>
                  <RotateCcw size={12} />
                  <span>Reset</span>
                </Button>
                {repoStatus?.repoRoot && (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() =>
                      onCustomizeApp(
                        repoStatus.repoRoot,
                        'Customize the Vibeness design system in packages/ui/src/ and apps/desktop/src/ui/styles.css: ',
                      )
                    }
                  >
                    <Sparkles size={12} />
                    <span>Edit with AI</span>
                  </Button>
                )}
              </div>
            </div>

            {/* ─── Top Settings Block: Appearance, Surface, Radius, Density, Lines ─── */}
            <Card fadingLines className="vn-ds-controls-card">
              <div className="vn-ds-controls-grid">
                {/* Appearance (Dark / Light) */}
                <div className="vn-ds-control">
                  <span className="vn-ds-label">Appearance</span>
                  <div className="vn-ds-seg">
                    <button
                      type="button"
                      className="vn-ds-seg-btn"
                      data-active={theme.mode === 'dark'}
                      onClick={() => handleModeChange('dark')}
                    >
                      <Moon size={12} />
                      <span>Dark</span>
                    </button>
                    <button
                      type="button"
                      className="vn-ds-seg-btn"
                      data-active={theme.mode === 'light'}
                      onClick={() => handleModeChange('light')}
                    >
                      <Sun size={12} />
                      <span>Light</span>
                    </button>
                  </div>
                </div>

                {/* Surface tone */}
                <div className="vn-ds-control">
                  <span className="vn-ds-label">Surface</span>
                  <div className="vn-ds-pill-row">
                    {visibleSurfaces.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        className="vn-ds-surface-chip"
                        data-active={theme.surface === s.id}
                        onClick={() => updateTheme({ surface: s.id })}
                      >
                        <span className="vn-ds-surface-swatch" style={{ background: s.swatch }} />
                        <span>{s.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Border radius */}
                <div className="vn-ds-control">
                  <div className="vn-ds-label-row">
                    <span className="vn-ds-label">Radius</span>
                    <span className="vn-ds-value">{theme.radius}px</span>
                  </div>
                  <div className="vn-ds-radius-row">
                    <Slider
                      value={theme.radius}
                      onValueChange={(v) => updateTheme({ radius: v })}
                      min={0}
                      max={18}
                      step={1}
                      aria-label="Border radius"
                    />
                    <div className="vn-ds-quick-radii">
                      {[0, 6, 10, 14].map((r) => (
                        <button
                          key={r}
                          type="button"
                          className="vn-ds-mini-chip"
                          data-active={theme.radius === r}
                          onClick={() => updateTheme({ radius: r })}
                        >
                          {r}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Density */}
                <div className="vn-ds-control">
                  <span className="vn-ds-label">Density</span>
                  <div className="vn-ds-seg">
                    {(['compact', 'default', 'comfortable'] as DensityOption[]).map((d) => (
                      <button
                        key={d}
                        type="button"
                        className="vn-ds-seg-btn"
                        data-active={theme.density === d}
                        onClick={() => updateTheme({ density: d })}
                      >
                        {d.charAt(0).toUpperCase() + d.slice(1)}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Crosshair fade */}
                <div className="vn-ds-control">
                  <span className="vn-ds-label">Crosshair lines</span>
                  <div className="vn-ds-seg">
                    {(['subtle', 'medium', 'crisp'] as FadeIntensityOption[]).map((f) => (
                      <button
                        key={f}
                        type="button"
                        className="vn-ds-seg-btn"
                        data-active={theme.fadeIntensity === f}
                        onClick={() => updateTheme({ fadeIntensity: f })}
                      >
                        {f.charAt(0).toUpperCase() + f.slice(1)}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </Card>

            {/* ─── Long Scrollable Component Catalog ─── */}

            {/* 1. Buttons */}
            <section className="vn-ds-section">
              <div className="vn-ds-section-head">
                <h3>Buttons</h3>
                <span>Variants, sizes, icons, loading &amp; disabled</span>
              </div>
              <Card className="vn-ds-block">
                <div className="vn-ds-demo-row">
                  <Button variant="primary">Primary</Button>
                  <Button variant="secondary">Secondary</Button>
                  <Button variant="outline">Outline</Button>
                  <Button variant="ghost">Ghost</Button>
                  <Button variant="destructive">Destructive</Button>
                  <Button variant="link">Link</Button>
                </div>
                <Separator />
                <div className="vn-ds-demo-row">
                  <Button variant="primary" size="sm">Small</Button>
                  <Button variant="primary" size="md">Medium</Button>
                  <Button variant="primary" size="lg">Large</Button>
                  <Button variant="outline" size="icon" aria-label="Add"><Plus size={14} /></Button>
                  <Button variant="primary" loading>Loading</Button>
                  <Button variant="outline" disabled>Disabled</Button>
                </div>
              </Card>
            </section>

            {/* 2. Badges & Chips */}
            <section className="vn-ds-section">
              <div className="vn-ds-section-head">
                <h3>Badges &amp; Chips</h3>
                <span>Status pills and removable tokens</span>
              </div>
              <Card className="vn-ds-block">
                <div className="vn-ds-demo-row">
                  <Badge variant="default">Default</Badge>
                  <Badge variant="accent">Accent</Badge>
                  <Badge variant="outline">Outline</Badge>
                  <Badge variant="success">Ready</Badge>
                  <Badge variant="warning">Pending</Badge>
                  <Badge variant="danger">Error</Badge>
                </div>
                <Separator />
                <div className="vn-ds-demo-row">
                  {demoChips.map((chip) => (
                    <span key={chip} className="ds-chip">
                      <FileCode size={11} />
                      <span>{chip}</span>
                      <button
                        type="button"
                        className="ds-chip-x"
                        onClick={() => setDemoChips((prev) => prev.filter((c) => c !== chip))}
                        aria-label={`Remove ${chip}`}
                      >
                        <X size={10} />
                      </button>
                    </span>
                  ))}
                  {demoChips.length < 3 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setDemoChips(['src/App.tsx', 'styles.css', 'theme.ts'])}
                    >
                      Restore chips
                    </Button>
                  )}
                </div>
              </Card>
            </section>

            {/* 3. Inputs & Textarea */}
            <section className="vn-ds-section">
              <div className="vn-ds-section-head">
                <h3>Inputs &amp; Textarea</h3>
                <span>Text fields, search, invalid &amp; disabled states</span>
              </div>
              <Card className="vn-ds-block">
                <div className="vn-ds-two-col">
                  <Input placeholder="Default input…" />
                  <div className="ds-input-icon-wrap">
                    <Search size={13} className="ds-input-icon" />
                    <Input className="ds-input-with-icon" placeholder="Search files or commands…" />
                  </div>
                  <Input invalid defaultValue="Invalid value" aria-invalid="true" />
                  <Input disabled defaultValue="Disabled input" />
                </div>
                <Textarea rows={3} placeholder="Multi-line textarea for prompts, notes, or custom instructions…" />
              </Card>
            </section>

            {/* 4. Selection Controls */}
            <section className="vn-ds-section">
              <div className="vn-ds-section-head">
                <h3>Selection Controls</h3>
                <span>Switch, checkbox, radio group &amp; slider</span>
              </div>
              <Card className="vn-ds-block">
                <div className="vn-ds-two-col">
                  <div className="vn-ds-demo-col">
                    <div className="vn-ds-inline-control">
                      <span>Symlink system skills</span>
                      <Switch checked={demoSwitchA} onCheckedChange={setDemoSwitchA} aria-label="Symlink skills" />
                    </div>
                    <div className="vn-ds-inline-control">
                      <span>Auto-open terminal</span>
                      <Switch checked={demoSwitchB} onCheckedChange={setDemoSwitchB} aria-label="Auto-open terminal" />
                    </div>
                    <Separator />
                    <Checkbox checked={demoCheckA} onCheckedChange={setDemoCheckA} label="Fading crosshair dividers" />
                    <Checkbox checked={demoCheckB} onCheckedChange={setDemoCheckB} label="Show timestamps in sidebar" />
                  </div>

                  <div className="vn-ds-demo-col">
                    <RadioGroup
                      value={demoRadio}
                      onValueChange={setDemoRadio}
                      options={[
                        { value: 'auto', label: 'Automatic', description: 'Follow active harness defaults' },
                        { value: 'confirm', label: 'Ask before running', description: 'Prompt on shell & file writes' },
                        { value: 'strict', label: 'Read-only', description: 'Inspect code without edits' },
                      ]}
                    />
                  </div>
                </div>
                <Separator />
                <div className="vn-ds-inline-control">
                  <span>Range slider ({demoSlider}%)</span>
                  <div style={{ width: 220 }}>
                    <Slider value={demoSlider} onValueChange={setDemoSlider} min={0} max={100} aria-label="Range" />
                  </div>
                </div>
              </Card>
            </section>

            {/* 5. Select, Popover, Tooltip & Dialogs */}
            <section className="vn-ds-section">
              <div className="vn-ds-section-head">
                <h3>Select, Popover, Tooltip &amp; Dialog</h3>
                <span>Interactive overlays and menus</span>
              </div>
              <Card className="vn-ds-block">
                <div className="vn-ds-demo-row">
                  <Select
                    value={demoSelect}
                    onValueChange={setDemoSelect}
                    options={[
                      { value: 'claude', label: 'Claude Code' },
                      { value: 'codex', label: 'OpenAI Codex' },
                      { value: 'agy', label: 'Antigravity' },
                    ]}
                  />
                  <PopoverDemo triggerLabel="Open Popover" title="Quick settings">
                    <p style={{ margin: 0 }}>Lightweight anchored popover for inline controls.</p>
                  </PopoverDemo>
                  <TooltipDemo label="Hover Tooltip" tip="Shortcut: ⌥Tab to switch profiles" />
                  <DialogDemo
                    triggerLabel="Open Dialog"
                    title="Confirm action"
                    description="Modal dialog styled with active surface, border, and radius tokens."
                    confirmLabel="Confirm"
                  >
                    <Input placeholder="Optional reason…" />
                  </DialogDemo>
                  <DialogDemo
                    triggerLabel="Destructive Dialog"
                    triggerVariant="destructive"
                    title="Delete workspace cache?"
                    description="This removes cached session metadata but keeps your project files untouched."
                    confirmLabel="Delete"
                  />
                </div>
              </Card>
            </section>

            {/* 6. Tabs, Accordion & Breadcrumb */}
            <section className="vn-ds-section">
              <div className="vn-ds-section-head">
                <h3>Tabs, Accordion &amp; Navigation</h3>
                <span>Structured disclosure and breadcrumbs</span>
              </div>
              <Card className="vn-ds-block">
                <Breadcrumb items={['Vibeness', 'Profiles', 'Work', 'Design System']} />
                <Separator />
                <Tabs value={demoTab} onValueChange={(v) => setDemoTab(String(v))}>
                  <TabsList>
                    <TabsTrigger value="overview">Overview</TabsTrigger>
                    <TabsTrigger value="tokens">Tokens</TabsTrigger>
                    <TabsTrigger value="shortcuts">Shortcuts</TabsTrigger>
                  </TabsList>
                  <TabsContent value="overview" className="vn-ds-demo-tab-panel">
                    Every component below reacts live to Appearance, Surface, Radius, and Density.
                  </TabsContent>
                  <TabsContent value="tokens" className="vn-ds-demo-tab-panel">
                    <code>mode: {theme.mode}</code> · <code>surface: {theme.surface}</code> ·{' '}
                    <code>radius: {theme.radius}px</code> · <code>density: {theme.density}</code>
                  </TabsContent>
                  <TabsContent value="shortcuts" className="vn-ds-demo-tab-panel">
                    Switch profile <Kbd>Ctrl</Kbd> + <Kbd>Tab</Kbd> · Toggle terminal{' '}
                    <Kbd>Ctrl</Kbd> + <Kbd>`</Kbd>
                  </TabsContent>
                </Tabs>
                <Separator />
                <Accordion
                  items={[
                    {
                      value: 'item-1',
                      title: 'How does profile isolation work?',
                      content:
                        'Isolated profiles store credentials in a hidden vault while symlinking your system skills and settings.',
                    },
                    {
                      value: 'item-2',
                      title: 'Can my agent modify these components?',
                      content:
                        'Yes — all UI primitives live in packages/ui/src/primitives.tsx on your custom git branch.',
                    },
                  ]}
                />
              </Card>
            </section>

            {/* 7. Alerts, Progress, Skeleton, Avatar, Table & Cards */}
            <section className="vn-ds-section">
              <div className="vn-ds-section-head">
                <h3>Feedback, Data &amp; Surfaces</h3>
                <span>Alerts, progress, skeletons, avatars, keyboard keys &amp; tables</span>
              </div>
              <Card className="vn-ds-block">
                <div className="vn-ds-two-col">
                  <Alert variant="default" title="Update available">
                    2 upstream commits ready for agent-reviewed merge.
                  </Alert>
                  <Alert variant="success" title="Harness connected">
                    Claude Code is signed in and ready.
                  </Alert>
                  <Alert variant="warning" title="Rate limit approaching">
                    82% of current context window used.
                  </Alert>
                  <Alert variant="danger" title="Command failed">
                    Exit code 1 — inspect terminal output.
                  </Alert>
                </div>

                <Separator />

                <div className="vn-ds-two-col">
                  <div className="vn-ds-demo-col">
                    <Progress value={68} label="Context window" />
                    <div className="vn-ds-demo-row">
                      <Avatar initials="AG" color="#8b5cf6" />
                      <Avatar initials="WK" color="#38bdf8" />
                      <Avatar initials="LB" color="#34d399" />
                      <Kbd>⌘</Kbd>
                      <Kbd>K</Kbd>
                      <Kbd>Esc</Kbd>
                    </div>
                  </div>
                  <div className="vn-ds-demo-col">
                    <Skeleton width="72%" height={14} />
                    <Skeleton width="100%" height={12} />
                    <Skeleton width="85%" height={12} />
                  </div>
                </div>

                <Separator />

                <div className="ds-table-wrap">
                  <table className="ds-table">
                    <thead>
                      <tr>
                        <th>Harness</th>
                        <th>Mode</th>
                        <th>Status</th>
                        <th>Config</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>Claude Code</td>
                        <td>System</td>
                        <td><Badge variant="success">Ready</Badge></td>
                        <td><code>~/.claude</code></td>
                      </tr>
                      <tr>
                        <td>Codex</td>
                        <td>Isolated</td>
                        <td><Badge variant="warning">Sign in</Badge></td>
                        <td><code>vault/codex</code></td>
                      </tr>
                      <tr>
                        <td>Antigravity</td>
                        <td>Keychain</td>
                        <td><Badge variant="success">Ready</Badge></td>
                        <td><code>~/.gemini</code></td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </Card>
            </section>

            {/* ─── 8. Chat & Agent Elements (Full Showcase) ─── */}
            <section className="vn-ds-section">
              <div className="vn-ds-section-head">
                <h3>Chat &amp; Agent Elements</h3>
                <span>Messages, markdown, thinking, tool calls, diffs, plans, permissions &amp; composer</span>
              </div>

              <div className="vn-ds-chat-showcase">
                {/* User Message */}
                <div className="vn-ds-chat-item">
                  <div className="vn-ds-demo-label">User Message</div>
                  <div className="vn-ds-chat-user-row">
                    <div className="dt-msg-bubble dt-msg-bubble-user">
                      Refactor{' '}
                      <span className="ds-chip">
                        <FileCode size={11} />
                        <span>src/server/profiles.ts</span>
                      </span>{' '}
                      to isolate credentials in a vault and symlink shared skills.
                    </div>
                  </div>
                </div>

                {/* Assistant Markdown + Code Block */}
                <div className="vn-ds-chat-item">
                  <div className="vn-ds-demo-label">Assistant Response &amp; Code Block</div>
                  <div className="vn-ds-chat-assistant">
                    <p style={{ margin: '0 0 8px' }}>
                      Moved isolated configs into <code>~/.vibeness/profiles/&lt;id&gt;/</code> while
                      keeping your project folder clean:
                    </p>
                    <pre className="vn-ds-code-block">
                      <code>{`const env = profileManager.resolveHarnessEnv(profile.id, 'claude');\n// => { CLAUDE_CONFIG_DIR: '~/.vibeness/profiles/work/claude' }`}</code>
                    </pre>
                  </div>
                </div>

                {/* Thinking / Reasoning */}
                <div className="vn-ds-chat-item">
                  <div className="vn-ds-demo-label">Thinking / Reasoning Block</div>
                  <details className="vn-ds-reasoning" open>
                    <summary>
                      <ChevronRight size={12} className="vn-ds-reasoning-chev" />
                      <span>Thought for 2.4s</span>
                    </summary>
                    <p>
                      Checking whether symlinking <code>skills/</code> and <code>settings.json</code>{' '}
                      preserves live edits from the system CLI while keeping <code>.credentials.json</code>{' '}
                      and <code>projects/</code> isolated per profile.
                    </p>
                  </details>
                </div>

                {/* Tool Call Cards (Completed + Diff & Running) */}
                <div className="vn-ds-chat-item">
                  <div className="vn-ds-demo-label">Tool Calls &amp; Inline Diff</div>
                  <div className="vn-ds-demo-col">
                    <div className="vn-ds-tool-card">
                      <div className="vn-ds-tool-head">
                        <Wrench size={12} />
                        <span className="vn-ds-tool-name">edit_file</span>
                        <code>src/server/profiles.ts</code>
                        <Badge variant="success">Done</Badge>
                      </div>
                      <div className="vn-ds-diff">
                        <div className="vn-ds-diff-del">- const dir = path.join(profile.baseDir, &apos;.claude&apos;);</div>
                        <div className="vn-ds-diff-add">+ const dir = this.getVaultDir(profile.id, &apos;claude&apos;);</div>
                      </div>
                    </div>

                    <div className="vn-ds-tool-card">
                      <div className="vn-ds-tool-head">
                        <Terminal size={12} />
                        <span className="vn-ds-tool-name">run_command</span>
                        <code>bun run typecheck</code>
                        <span className="vn-ds-running-pill">
                          <Loader2 size={11} className="vn-hm-spin" />
                          Running
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Execution Plan */}
                <div className="vn-ds-chat-item">
                  <div className="vn-ds-demo-label">Execution Plan Checklist</div>
                  <div className="dt-plan">
                    <div className="dt-plan-header">
                      <span className="dt-plan-title">Plan</span>
                      <span className="dt-plan-count">2 / 4</span>
                    </div>
                    <div className="vn-ds-plan-list">
                      <div className="vn-ds-plan-row" data-status="completed">
                        <Check size={12} /> <span>Create Harness Vault directory layout</span>
                      </div>
                      <div className="vn-ds-plan-row" data-status="completed">
                        <Check size={12} /> <span>Symlink shared skills &amp; settings</span>
                      </div>
                      <div className="vn-ds-plan-row" data-status="in_progress">
                        <Loader2 size={12} className="vn-hm-spin" /> <span>Wire integrated PTY terminal</span>
                      </div>
                      <div className="vn-ds-plan-row" data-status="pending">
                        <Circle size={11} /> <span>Run end-to-end verification</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Permission Approval Card */}
                <div className="vn-ds-chat-item">
                  <div className="vn-ds-demo-label">Permission Request Card</div>
                  <Card className="vn-ds-perm-card">
                    <div className="vn-ds-perm-head">
                      <Shield size={14} className="vn-ds-accent-icon" />
                      <div>
                        <div className="vn-ds-perm-title">Allow shell command?</div>
                        <div className="vn-ds-perm-sub">
                          <code>bun add @xterm/xterm @xterm/addon-fit</code>
                        </div>
                      </div>
                    </div>
                    <div className="vn-ds-demo-row">
                      <Button variant="primary" size="sm">Allow once</Button>
                      <Button variant="secondary" size="sm">Allow always</Button>
                      <Button variant="ghost" size="sm">Reject</Button>
                    </div>
                  </Card>
                </div>

                {/* Composer Preview */}
                <div className="vn-ds-chat-item">
                  <div className="vn-ds-demo-label">Chat Composer Frame</div>
                  <div className="dt-composer-welcome">
                    <span className="dt-xhair dt-xhair-top" aria-hidden="true" />
                    <span className="dt-xhair dt-xhair-bottom" aria-hidden="true" />
                    <span className="dt-xhair dt-xhair-left" aria-hidden="true" />
                    <span className="dt-xhair dt-xhair-right" aria-hidden="true" />
                    <div style={{ fontSize: 13, color: 'var(--text-muted)', minHeight: 34 }}>
                      Describe a task, build a tool, or customize Vibeness itself…
                    </div>
                    <div className="vn-ds-inline-control">
                      <Button variant="outline" size="icon" aria-label="Attach"><Plus size={13} /></Button>
                      <Button variant="primary" size="sm">Send</Button>
                    </div>
                  </div>
                </div>
              </div>
            </section>
          </div>
        ) : (
          /* ─── Section 2: Git & Self-Updates ─── */
          <div className="vn-ds-flow">
            <Card fadingLines className="vn-ds-controls-card">
              <div className="vn-ds-card-head">
                <div>
                  <h2>Git &amp; Updates</h2>
                  <p>
                    Vibeness runs from a local git repository on your machine so your agent can
                    customize UI &amp; core and selectively merge upstream updates.
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void loadSelfUpdateStatus(true)}
                  disabled={repoLoading}
                >
                  <RefreshCw size={12} />
                  <span>{repoLoading ? 'Checking…' : 'Check updates'}</span>
                </Button>
              </div>

              {repoStatus && (
                <div className="vn-git-summary">
                  <div className="vn-git-row">
                    <span>Branch</span>
                    <Badge variant="accent">{repoStatus.branch}</Badge>
                  </div>
                  <div className="vn-git-row">
                    <span>Local changes</span>
                    <span>{repoStatus.modifiedFiles.length} modified files</span>
                  </div>
                  <div className="vn-git-row">
                    <span>Repository</span>
                    <code>{repoStatus.repoRoot}</code>
                  </div>
                  {repoStatus.remoteName && (
                    <div className="vn-git-row">
                      <span>Upstream</span>
                      <span>
                        {repoStatus.behindCount} incoming · {repoStatus.customCommits.length} ahead
                      </span>
                    </div>
                  )}
                </div>
              )}

              {repoMsg && <div className="vn-git-msg">{repoMsg}</div>}

              <div className="vn-ds-demo-row">
                {repoStatus && repoStatus.branch !== 'custom' && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={repoBusy !== null}
                    onClick={() => void handlePrepareBranch()}
                  >
                    <GitBranch size={12} />
                    <span>Switch to custom branch</span>
                  </Button>
                )}
                {repoStatus?.repoRoot && (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => onCustomizeApp(repoStatus.repoRoot)}
                  >
                    <Sparkles size={12} />
                    <span>Customize Vibeness with AI</span>
                  </Button>
                )}
                {repoStatus && repoStatus.behindCount > 0 && (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={repoBusy !== null}
                    onClick={() => void handleStartAgentMerge()}
                  >
                    <span>Agent-reviewed merge ({repoStatus.behindCount})</span>
                  </Button>
                )}
              </div>
            </Card>
          </div>
        )}
      </div>
      </div>
    </div>
  );
}
