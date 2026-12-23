import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, FolderOpen, Plus, TerminalSquare, Trash2 } from 'lucide-react';
import type {
  HarnessAuthMode,
  HarnessProfileConfig,
  VibenessProfile,
} from '../../server/profiles';
import { apiFetch } from '../api';

const PRESET_COLORS = ['#8b5cf6', '#38bdf8', '#34d399', '#f59e0b', '#f472b6', '#fb7185'];
const PRESET_ICONS = ['🚀', '💼', '⚡', '🧪', '🎨', '🛠️', '🧠', '🌿'];

function hsvToHex(h: number, s: number, v: number): string {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toHex = (n: number) =>
    Math.round((n + m) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function hexToHsv(hex: string): { h: number; s: number; v: number } {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return { h: 258, s: 0.63, v: 0.96 };
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
  }
  if (h < 0) h += 360;
  return { h, s: max === 0 ? 0 : d / max, v: max };
}

function CustomColorPopover({
  value,
  onChange,
  onClose,
}: {
  value: string;
  onChange: (hex: string) => void;
  onClose: () => void;
}) {
  const [hsv, setHsv] = useState(() => hexToHsv(value));
  const [hexDraft, setHexDraft] = useState(value);
  const padRef = useRef<HTMLDivElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [onClose]);

  const applyHsv = (next: { h: number; s: number; v: number }) => {
    setHsv(next);
    const hex = hsvToHex(next.h, next.s, next.v);
    setHexDraft(hex);
    onChange(hex);
  };

  const updateFromPointer = (clientX: number, clientY: number) => {
    const pad = padRef.current;
    if (!pad) return;
    const rect = pad.getBoundingClientRect();
    const s = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const v = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / rect.height));
    applyHsv({ h: hsv.h, s, v });
  };

  return (
    <div className="vn-cp-popover" ref={wrapRef} role="dialog" aria-label="Custom color picker">
      <div
        ref={padRef}
        className="vn-cp-pad"
        style={{ backgroundColor: `hsl(${hsv.h}, 100%, 50%)` }}
        onPointerDown={(e) => {
          e.preventDefault();
          updateFromPointer(e.clientX, e.clientY);
          const onMove = (ev: PointerEvent) => updateFromPointer(ev.clientX, ev.clientY);
          const onUp = () => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
          };
          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', onUp);
        }}
      >
        <div className="vn-cp-pad-white" />
        <div className="vn-cp-pad-black" />
        <span
          className="vn-cp-thumb"
          style={{
            left: `${hsv.s * 100}%`,
            top: `${(1 - hsv.v) * 100}%`,
            background: value,
          }}
        />
      </div>

      <input
        type="range"
        min={0}
        max={359}
        value={Math.round(hsv.h)}
        onChange={(e) => applyHsv({ ...hsv, h: Number(e.target.value) })}
        className="vn-cp-hue"
        aria-label="Hue"
      />

      <div className="vn-cp-hex-row">
        <span className="vn-cp-preview" style={{ background: value }} />
        <input
          type="text"
          className="vn-cp-hex-input"
          value={hexDraft}
          maxLength={7}
          onChange={(e) => {
            const raw = e.target.value;
            setHexDraft(raw);
            if (/^#[0-9a-fA-F]{6}$/.test(raw)) {
              setHsv(hexToHsv(raw));
              onChange(raw);
            }
          }}
        />
      </div>
    </div>
  );
}

interface ProfileEditorPageProps {
  mode: 'create' | 'edit';
  initialProfile?: VibenessProfile | null;
  profiles: VibenessProfile[];
  onCancel: () => void;
  onSave: (input: {
    profileId?: string;
    name: string;
    color: string;
    icon?: string;
    baseDir: string;
    agentAccess: { chats: boolean };
    harnesses: {
      claude: HarnessProfileConfig;
      codex: HarnessProfileConfig;
      agy: HarnessProfileConfig;
    };
  }) => Promise<void>;
  onDelete?: (profileId: string) => Promise<void>;
  onOpenTerminal?: (profileId: string) => void;
}

export function ProfileEditorPage({
  mode,
  initialProfile,
  profiles,
  onCancel,
  onSave,
  onDelete,
  onOpenTerminal,
}: ProfileEditorPageProps) {
  const [name, setName] = useState(initialProfile?.name ?? '');
  const [color, setColor] = useState(
    initialProfile?.color ?? PRESET_COLORS[profiles.length % PRESET_COLORS.length],
  );
  const [icon, setIcon] = useState(initialProfile?.icon ?? '');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [baseDir, setBaseDir] = useState(initialProfile?.baseDir ?? '');
  const [pickingDir, setPickingDir] = useState(false);
  const [readChats, setReadChats] = useState(initialProfile?.agentAccess?.chats === true);

  const [claudeCfg, setClaudeCfg] = useState<HarnessProfileConfig>(
    initialProfile?.harnesses.claude ?? { mode: 'isolated', shareSystemConfig: true },
  );
  const [codexCfg, setCodexCfg] = useState<HarnessProfileConfig>(
    initialProfile?.harnesses.codex ?? { mode: 'isolated', shareSystemConfig: true },
  );
  const [saving, setSaving] = useState(false);
  const nameInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    nameInputRef.current?.focus();
  }, []);

  const otherProfiles = profiles.filter((p) => p.id !== initialProfile?.id);
  const isCustomColor = !PRESET_COLORS.includes(color.toLowerCase());
  const slugHint =
    name
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, '-')
      .replace(/^-|-$/g, '') || 'NewProfile';

  const encodeHarnessValue = (cfg: HarnessProfileConfig): string =>
    cfg.mode === 'inherit' ? `inherit:${cfg.inheritFromProfileId || 'default'}` : cfg.mode;

  const decodeHarnessValue = (val: string, prev: HarnessProfileConfig): HarnessProfileConfig => {
    if (val.startsWith('inherit:')) {
      return { mode: 'inherit', inheritFromProfileId: val.slice('inherit:'.length) };
    }
    if (val === 'isolated') {
      return { mode: 'isolated', shareSystemConfig: prev.shareSystemConfig ?? true };
    }
    return { mode: val as HarnessAuthMode };
  };

  const handleChooseFolder = async () => {
    setPickingDir(true);
    try {
      const res = await apiFetch('/pick-directory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ defaultPath: baseDir || undefined }),
      });
      if (res.ok) {
        const data = (await res.json()) as { ok: boolean; path?: string };
        if (data.ok && data.path) {
          setBaseDir(data.path);
        }
      }
    } finally {
      setPickingDir(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      await onSave({
        profileId: initialProfile?.id,
        name: name.trim(),
        color,
        icon: icon.trim(),
        baseDir: baseDir.trim(),
        agentAccess: { chats: readChats },
        harnesses: {
          claude: claudeCfg,
          codex: codexCfg,
          agy: { mode: 'system' },
        },
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="vn-page-wrap">
      <form className="vn-page-card" onSubmit={(e) => void handleSubmit(e)}>
        <div className="vn-page-head">
          <button type="button" className="vc-back-btn" onClick={onCancel}>
            <ArrowLeft size={13} />
            <span>Back</span>
          </button>
          <h1>{mode === 'create' ? 'New profile' : 'Edit profile'}</h1>
        </div>

        {/* 1. Profile name right at the top with autofocus */}
        <div className="vn-field">
          <label htmlFor="vn-profile-name">Profile name</label>
          <input
            id="vn-profile-name"
            ref={nameInputRef}
            type="text"
            className="vn-name-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Work, Personal, Client…"
            autoFocus
            required
          />
          <p className="vn-field-caption">
            Each profile keeps its own base folder for projects &amp; isolated harness credentials —
            switch anytime with <kbd>⌥Tab</kbd>.
          </p>
        </div>

        {/* 2. Accent color with '+' custom HSL popover */}
        <div className="vn-field">
          <span>Accent color</span>
          <div className="vn-color-row">
            {PRESET_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                className="vn-color-dot"
                data-selected={color.toLowerCase() === c}
                style={{ background: c }}
                onClick={() => {
                  setColor(c);
                  setPickerOpen(false);
                }}
                aria-label={`Select color ${c}`}
              />
            ))}

            <div className="vn-cp-wrap">
              <button
                type="button"
                className="vn-color-dot vn-color-add"
                data-selected={isCustomColor}
                style={isCustomColor ? { background: color } : undefined}
                onClick={() => setPickerOpen((v) => !v)}
                title="Pick custom color"
                aria-label="Pick custom color"
              >
                <Plus size={12} />
              </button>
              {pickerOpen && (
                <CustomColorPopover
                  value={color}
                  onChange={setColor}
                  onClose={() => setPickerOpen(false)}
                />
              )}
            </div>
          </div>
        </div>

        {/* 2b. Optional Emoji / Icon */}
        <div className="vn-field">
          <span>Icon (optional)</span>
          <div className="vn-icon-row">
            <button
              type="button"
              className="vn-icon-chip"
              data-selected={!icon}
              onClick={() => setIcon('')}
              title="Use color dot only"
            >
              <span className="vn-profile-dot" style={{ background: color }} />
            </button>
            {PRESET_ICONS.map((em) => (
              <button
                key={em}
                type="button"
                className="vn-icon-chip"
                data-selected={icon === em}
                onClick={() => setIcon(em)}
                title={`Use ${em}`}
              >
                {em}
              </button>
            ))}
            <input
              type="text"
              className="vn-icon-input"
              value={icon}
              onChange={(e) => setIcon(e.target.value.slice(0, 4))}
              placeholder="Emoji…"
              aria-label="Custom emoji"
            />
          </div>
        </div>

        {/* 3. Clean default folder picked via Finder */}
        <div className="vn-field">
          <span>Default folder</span>
          <button
            type="button"
            className="vn-folder-picker-btn"
            onClick={() => void handleChooseFolder()}
            disabled={pickingDir}
          >
            <FolderOpen size={14} className="vn-folder-icon" />
            <span className="vn-folder-path" title={baseDir || `~/Vibeness/${slugHint}`}>
              {baseDir || `~/Vibeness/${slugHint}`}
            </span>
            <span className="vn-folder-action">{pickingDir ? 'Opening…' : 'Choose…'}</span>
          </button>
          <span className="vn-field-hint">
            Clean folder for your projects (no hidden config clutter inside). You can still start
            sessions in any folder on disk.
          </span>
        </div>

        {/* 4. Clean 3-row Harnesses table with symlink sharing */}
        <div className="vn-field">
          <span>Harnesses</span>
          <div className="vn-harness-table">
            <div className="vn-harness-group">
              <div className="vn-harness-tr">
                <span className="vn-harness-label">Claude Code</span>
                <select
                  className="vn-harness-select"
                  value={encodeHarnessValue(claudeCfg)}
                  onChange={(e) => setClaudeCfg(decodeHarnessValue(e.target.value, claudeCfg))}
                >
                  <option value="system">System default (~/.claude)</option>
                  <option value="isolated">Own account (isolated vault)</option>
                  {otherProfiles.map((op) => (
                    <option key={op.id} value={`inherit:${op.id}`}>
                      Inherit from {op.name}
                    </option>
                  ))}
                </select>
              </div>
              {claudeCfg.mode === 'isolated' && (
                <label className="vn-harness-subrow">
                  <input
                    type="checkbox"
                    checked={claudeCfg.shareSystemConfig !== false}
                    onChange={(e) =>
                      setClaudeCfg({ ...claudeCfg, shareSystemConfig: e.target.checked })
                    }
                  />
                  <span>
                    Symlink skills, agents &amp; settings from <code>~/.claude</code> (isolate login
                    &amp; history only)
                  </span>
                </label>
              )}
            </div>

            <div className="vn-harness-group">
              <div className="vn-harness-tr">
                <span className="vn-harness-label">Codex</span>
                <select
                  className="vn-harness-select"
                  value={encodeHarnessValue(codexCfg)}
                  onChange={(e) => setCodexCfg(decodeHarnessValue(e.target.value, codexCfg))}
                >
                  <option value="system">System default (~/.codex)</option>
                  <option value="isolated">Own account (isolated vault)</option>
                  {otherProfiles.map((op) => (
                    <option key={op.id} value={`inherit:${op.id}`}>
                      Inherit from {op.name}
                    </option>
                  ))}
                </select>
              </div>
              {codexCfg.mode === 'isolated' && (
                <label className="vn-harness-subrow">
                  <input
                    type="checkbox"
                    checked={codexCfg.shareSystemConfig !== false}
                    onChange={(e) =>
                      setCodexCfg({ ...codexCfg, shareSystemConfig: e.target.checked })
                    }
                  />
                  <span>
                    Symlink skills &amp; config from <code>~/.codex</code> (isolate login &amp;
                    sessions only)
                  </span>
                </label>
              )}
            </div>

            <div className="vn-harness-tr">
              <span className="vn-harness-label">Antigravity</span>
              <span
                className="vn-harness-shared-pill"
                title="Antigravity (agy) stores OAuth in macOS Keychain. Isolated accounts require a container or GCP ADC."
              >
                System Keychain · Container for isolation
              </span>
            </div>
          </div>
        </div>

        <div className="vn-field">
          <span>Agents</span>
          <label className="vn-agent-access">
            <input type="checkbox" checked={readChats} onChange={(e) => setReadChats(e.target.checked)} />
            <span>
              Let agents read the other chats of this profile
              <small>
                Claude Code, Codex and Antigravity can find and quote what you discussed with each other,
                including sessions that are only in their own history. What an agent reads goes to its
                provider. Applies to chats you start or reopen from now on.
              </small>
            </span>
          </label>
        </div>

        <div className="vn-page-footer">
          <div className="vn-form-actions">
            {mode === 'edit' && initialProfile && initialProfile.id !== 'default' && onDelete && (
              <button
                type="button"
                className="vc-btn"
                data-size="md"
                data-variant="danger"
                onClick={() => void onDelete(initialProfile.id)}
              >
                <Trash2 size={13} />
                <span>Delete</span>
              </button>
            )}
            {mode === 'edit' && initialProfile && onOpenTerminal && (
              <button
                type="button"
                className="vc-btn"
                data-size="md"
                onClick={() => onOpenTerminal(initialProfile.id)}
                title="Open built-in terminal with this profile's CLAUDE_CONFIG_DIR & CODEX_HOME"
              >
                <TerminalSquare size={13} />
                <span>Terminal</span>
              </button>
            )}
          </div>

          <div className="vn-form-actions">
            <button type="button" className="vc-btn" data-size="md" onClick={onCancel}>
              Cancel
            </button>
            <button
              type="submit"
              className="vc-btn"
              data-size="md"
              data-variant="primary"
              disabled={!name.trim() || saving}
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
