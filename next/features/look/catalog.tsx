import {
  Accordion, Alert, Avatar, Badge, Breadcrumb, Button, Card, Checkbox, DialogDemo, Input, Kbd, PopoverDemo, Progress, RadioGroup, Select, Separator, Skeleton, Slider, Switch, Tabs, TabsContent, TabsList, TabsTrigger, Textarea,
  TooltipDemo, useAppearance,
} from '@vibeness/ui';
import { Check, ChevronRight, Circle, FileCode, Loader2, Plus, Search, Shield, Terminal, Wrench, X } from 'lucide-react';
import { useState } from 'react';

/** Everything the window is built of, to see at once what a theme does. Nothing here has an effect. */
export function Catalog() {
  const look = useAppearance();
  const [demoSwitchA, setDemoSwitchA] = useState(true);
  const [demoSwitchB, setDemoSwitchB] = useState(false);
  const [demoCheckA, setDemoCheckA] = useState(true);
  const [demoCheckB, setDemoCheckB] = useState(false);
  const [demoRadio, setDemoRadio] = useState('auto');
  const [demoSlider, setDemoSlider] = useState(64);
  const [demoSelect, setDemoSelect] = useState('claude');
  const [demoTab, setDemoTab] = useState('overview');
  const [demoChips, setDemoChips] = useState(['src/App.tsx', 'theme.css', 'theme.ts']);
  return (
    <>
    {/* 1. Buttons */}
    <section className="look-section">
      <div className="look-section-head">
        <h3>Buttons</h3>
        <span>Variants, sizes, icons, loading &amp; disabled</span>
      </div>
      <Card className="look-block">
        <div className="look-demo-row">
          <Button variant="primary">Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="outline">Outline</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="destructive">Destructive</Button>
          <Button variant="link">Link</Button>
        </div>
        <Separator />
        <div className="look-demo-row">
          <Button variant="primary" size="sm">Small</Button>
          <Button variant="primary" size="md">Medium</Button>
          <Button variant="primary" size="lg">Large</Button>
          <Button variant="outline" size="icon" aria-label="Add"><Plus size={14} /></Button>
          <Button variant="primary" loading>Loading</Button>
          <Button variant="outline" disabled>Disabled</Button>
        </div>
      </Card>
    </section>
    <section className="look-section">
      <div className="look-section-head">
        <h3>Badges &amp; Chips</h3>
        <span>Status pills and removable tokens</span>
      </div>
      <Card className="look-block">
        <div className="look-demo-row">
          <Badge variant="default">Default</Badge>
          <Badge variant="accent">Accent</Badge>
          <Badge variant="outline">Outline</Badge>
          <Badge variant="success">Ready</Badge>
          <Badge variant="warning">Pending</Badge>
          <Badge variant="danger">Error</Badge>
        </div>
        <Separator />
        <div className="look-demo-row">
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
              onClick={() => setDemoChips(['src/App.tsx', 'theme.css', 'theme.ts'])}
            >
              Restore chips
            </Button>
          )}
        </div>
      </Card>
    </section>
    <section className="look-section">
      <div className="look-section-head">
        <h3>Inputs &amp; Textarea</h3>
        <span>Text fields, search, invalid &amp; disabled states</span>
      </div>
      <Card className="look-block">
        <div className="look-two-col">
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
    <section className="look-section">
      <div className="look-section-head">
        <h3>Selection Controls</h3>
        <span>Switch, checkbox, radio group &amp; slider</span>
      </div>
      <Card className="look-block">
        <div className="look-two-col">
          <div className="look-demo-col">
            <div className="look-inline-control">
              <span>Check for updates</span>
              <Switch checked={demoSwitchA} onCheckedChange={setDemoSwitchA} aria-label="Check for updates" />
            </div>
            <div className="look-inline-control">
              <span>Auto-open terminal</span>
              <Switch checked={demoSwitchB} onCheckedChange={setDemoSwitchB} aria-label="Auto-open terminal" />
            </div>
            <Separator />
            <Checkbox checked={demoCheckA} onCheckedChange={setDemoCheckA} label="Fading crosshair dividers" />
            <Checkbox checked={demoCheckB} onCheckedChange={setDemoCheckB} label="Show timestamps in sidebar" />
          </div>
          <div className="look-demo-col">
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
        <div className="look-inline-control">
          <span>Range slider ({demoSlider}%)</span>
          <div style={{ width: 220 }}>
            <Slider value={demoSlider} onValueChange={setDemoSlider} min={0} max={100} aria-label="Range" />
          </div>
        </div>
      </Card>
    </section>
    <section className="look-section">
      <div className="look-section-head">
        <h3>Select, Popover, Tooltip &amp; Dialog</h3>
        <span>Interactive overlays and menus</span>
      </div>
      <Card className="look-block">
        <div className="look-demo-row">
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
    <section className="look-section">
      <div className="look-section-head">
        <h3>Tabs, Accordion &amp; Navigation</h3>
        <span>Structured disclosure and breadcrumbs</span>
      </div>
      <Card className="look-block">
        <Breadcrumb items={['Vibeness', 'Profiles', 'Work', 'Design System']} />
        <Separator />
        <Tabs value={demoTab} onValueChange={(v) => setDemoTab(String(v))}>
          <TabsList>
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="tokens">Tokens</TabsTrigger>
            <TabsTrigger value="shortcuts">Shortcuts</TabsTrigger>
          </TabsList>
          <TabsContent value="overview" className="look-demo-tab-panel">
            Every component here follows Appearance, Surface, Radius and Density at once.
          </TabsContent>
          <TabsContent value="tokens" className="look-demo-tab-panel">
            <code>mode: {look.mode}</code> · <code>surface: {look.surface[look.mode]}</code> ·{' '}
            <code>radius: {look.radius}px</code> · <code>density: {look.density}</code>
          </TabsContent>
          <TabsContent value="shortcuts" className="look-demo-tab-panel">
            Switch profile <Kbd>⌥</Kbd> + <Kbd>Tab</Kbd> · Toggle terminal{' '}
            <Kbd>⌘</Kbd> + <Kbd>J</Kbd>
          </TabsContent>
        </Tabs>
        <Separator />
        <Accordion
          items={[
            {
              value: 'item-1',
              title: 'How does profile isolation work?',
              content:
                'Each new profile starts with logins of its own. Sign in again to use the same account.',
            },
            {
              value: 'item-2',
              title: 'Can my agent modify these components?',
              content:
                'Not these. But every feature can be copied and changed: Settings → Features → Customize.',
            },
          ]}
        />
      </Card>
    </section>
    <section className="look-section">
      <div className="look-section-head">
        <h3>Feedback, Data &amp; Surfaces</h3>
        <span>Alerts, progress, skeletons, avatars, keyboard keys &amp; tables</span>
      </div>
      <Card className="look-block">
        <div className="look-two-col">
          <Alert variant="default" title="Update available">
            Version 1.2.0 is ready to be used.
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
        <div className="look-two-col">
          <div className="look-demo-col">
            <Progress value={68} label="Context window" />
            <div className="look-demo-row">
              <Avatar initials="AG" color="#8b5cf6" />
              <Avatar initials="WK" color="#38bdf8" />
              <Avatar initials="LB" color="#34d399" />
              <Kbd>⌘</Kbd>
              <Kbd>K</Kbd>
              <Kbd>Esc</Kbd>
            </div>
          </div>
          <div className="look-demo-col">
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
                <td><code>In the profile</code></td>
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
    <section className="look-section">
      <div className="look-section-head">
        <h3>Chat &amp; Agent Elements</h3>
        <span>Messages, markdown, thinking, tool calls, diffs, plans, permissions &amp; composer</span>
      </div>
      <div className="look-chat-showcase">
        <div className="look-chat-item">
          <div className="look-demo-label">User Message</div>
          <div className="look-chat-user-row">
            <div className="look-user">
              Refactor{' '}
              <span className="ds-chip">
                <FileCode size={11} />
                <span>src/checkout.ts</span>
              </span>{' '}
              so that the total comes from the cart.
            </div>
          </div>
        </div>
        <div className="look-chat-item">
          <div className="look-demo-label">Assistant Response &amp; Code Block</div>
          <div className="look-chat-assistant">
            <p style={{ margin: '0 0 8px' }}>
              The total is now computed in <code>src/cart.ts</code>,
              and the checkout only shows it:
            </p>
            <pre className="look-code-block">
              <code>{`const total = items.reduce((sum, item) => sum + item.price, 0);\n// => 42`}</code>
            </pre>
          </div>
        </div>
        <div className="look-chat-item">
          <div className="look-demo-label">Thinking / Reasoning Block</div>
          <details className="look-reasoning" open>
            <summary>
              <ChevronRight size={12} className="look-reasoning-chev" />
              <span>Thought for 2.4s</span>
            </summary>
            <p>
              Checking that nobody else computes the total.
            </p>
          </details>
        </div>
        <div className="look-chat-item">
          <div className="look-demo-label">Tool Calls &amp; Inline Diff</div>
          <div className="look-demo-col">
            <div className="look-tool-card">
              <div className="look-tool-head">
                <Wrench size={12} />
                <span className="look-tool-name">edit_file</span>
                <code>src/checkout.ts</code>
                <Badge variant="success">Done</Badge>
              </div>
              <div className="look-diff">
                <div className="look-diff-del">- const total = items[0].price;</div>
                <div className="look-diff-add">+ const total = cart.total();</div>
              </div>
            </div>
            <div className="look-tool-card">
              <div className="look-tool-head">
                <Terminal size={12} />
                <span className="look-tool-name">run_command</span>
                <code>bun run typecheck</code>
                <span className="look-running-pill">
                  <Loader2 size={11} className="look-spin" />
                  Running
                </span>
              </div>
            </div>
          </div>
        </div>
        <div className="look-chat-item">
          <div className="look-demo-label">Execution Plan Checklist</div>
          <div className="look-plan">
            <div className="look-plan-head">
              <span>Plan</span>
              <span>2 / 4</span>
            </div>
            <div className="look-plan-list">
              <div className="look-plan-row" data-status="completed">
                <Check size={12} /> <span>Compute the total in the cart</span>
              </div>
              <div className="look-plan-row" data-status="completed">
                <Check size={12} /> <span>Use it in the checkout</span>
              </div>
              <div className="look-plan-row" data-status="in_progress">
                <Loader2 size={12} className="look-spin" /> <span>Run the tests</span>
              </div>
              <div className="look-plan-row" data-status="pending">
                <Circle size={11} /> <span>Update the docs</span>
              </div>
            </div>
          </div>
        </div>
        <div className="look-chat-item">
          <div className="look-demo-label">Permission Request Card</div>
          <Card className="look-perm-card">
            <div className="look-perm-head">
              <Shield size={14} className="look-accent-icon" />
              <div>
                <div className="look-perm-title">Allow shell command?</div>
                <div className="look-perm-sub">
                  <code>bun add zod</code>
                </div>
              </div>
            </div>
            <div className="look-demo-row">
              <Button variant="primary" size="sm">Allow once</Button>
              <Button variant="secondary" size="sm">Allow always</Button>
              <Button variant="ghost" size="sm">Reject</Button>
            </div>
          </Card>
        </div>
        <div className="look-chat-item">
          <div className="look-demo-label">Chat Composer Frame</div>
          <div className="look-composer">
            <div className="look-composer-placeholder">
              Describe a task, or ask for anything
            </div>
            <div className="look-inline-control">
              <Button variant="outline" size="icon" aria-label="Attach"><Plus size={13} /></Button>
              <Button variant="primary" size="sm">Send</Button>
            </div>
          </div>
        </div>
      </div>
    </section>
    </>
  );
}
