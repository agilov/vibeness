import { useState } from 'react';
import { Check, Info, Plus, Shield, Trash2, User, X } from 'lucide-react';
import type {
  HarnessAuthMode,
  HarnessProfileConfig,
  VibenessProfile,
} from '../../server/profiles';

interface ProfileModalProps {
  profiles: VibenessProfile[];
  activeProfileId: string;
  activeMeta?: {
    claudeConfigDir: string | null;
    codexHome: string | null;
    agyNotice: string;
  } | null;
  onClose: () => void;
  onSelectProfile: (id: string) => void;
  onCreateProfile: (input: {
    name: string;
    harnesses: {
      claude: HarnessProfileConfig;
      codex: HarnessProfileConfig;
      agy: HarnessProfileConfig;
    };
  }) => Promise<void>;
  onUpdateHarness: (
    profileId: string,
    harnessId: 'claude' | 'codex' | 'agy',
    config: HarnessProfileConfig,
  ) => Promise<void>;
  onDeleteProfile: (id: string) => Promise<void>;
}

const HARNESS_LIST: Array<{ id: 'claude' | 'codex' | 'agy'; label: string; supportsIsolation: boolean }> = [
  { id: 'claude', label: 'Claude Code', supportsIsolation: true },
  { id: 'codex', label: 'Codex', supportsIsolation: true },
  { id: 'agy', label: 'Antigravity (agy)', supportsIsolation: false },
];

export function ProfileModal({
  profiles,
  activeProfileId,
  activeMeta,
  onClose,
  onSelectProfile,
  onCreateProfile,
  onUpdateHarness,
  onDeleteProfile,
}: ProfileModalProps) {
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [claudeMode, setClaudeMode] = useState<HarnessAuthMode>('isolated');
  const [claudeInherit, setClaudeInherit] = useState<string>('default');
  const [codexMode, setCodexMode] = useState<HarnessAuthMode>('isolated');
  const [codexInherit, setCodexInherit] = useState<string>('default');

  const activeProfile = profiles.find((p) => p.id === activeProfileId) ?? profiles[0];

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    await onCreateProfile({
      name: newName.trim(),
      harnesses: {
        claude:
          claudeMode === 'inherit'
            ? { mode: 'inherit', inheritFromProfileId: claudeInherit }
            : { mode: claudeMode },
        codex:
          codexMode === 'inherit'
            ? { mode: 'inherit', inheritFromProfileId: codexInherit }
            : { mode: codexMode },
        agy: { mode: 'system' },
      },
    });
    setNewName('');
    setCreating(false);
  };

  return (
    <div className="vn-modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="vn-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Vibeness Profiles"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="vn-modal-head">
          <div className="vn-modal-title-wrap">
            <User size={15} />
            <h2>Profiles &amp; Harness Auth</h2>
          </div>
          <button type="button" className="vc-close-btn" onClick={onClose} aria-label="Close">
            <X size={14} />
          </button>
        </div>

        <div className="vn-modal-body">
          <div className="vn-profile-list">
            {profiles.map((p) => {
              const isActive = p.id === activeProfileId;
              return (
                <div
                  key={p.id}
                  className="vn-profile-row"
                  data-active={isActive}
                  onClick={() => onSelectProfile(p.id)}
                >
                  <span className="vn-profile-dot" style={{ background: p.color }} />
                  <span className="vn-profile-name">{p.name}</span>
                  {isActive && <Check size={13} className="vn-profile-check" />}
                  {p.id !== 'default' && (
                    <button
                      type="button"
                      className="vc-icon-btn vc-icon-btn-danger"
                      title="Delete profile"
                      onClick={(e) => {
                        e.stopPropagation();
                        void onDeleteProfile(p.id);
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              );
            })}
            <button
              type="button"
              className="vn-profile-add-btn"
              onClick={() => setCreating((v) => !v)}
            >
              <Plus size={13} />
              <span>New profile</span>
            </button>
          </div>

          {creating ? (
            <form className="vn-profile-form" onSubmit={(e) => void handleCreate(e)}>
              <label className="vn-field">
                <span>Profile name</span>
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Work, Client A, Experiments…"
                  autoFocus
                />
              </label>

              <div className="vn-field">
                <span>Claude Code auth</span>
                <div className="vn-seg-row">
                  {(['isolated', 'inherit', 'system'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      className="vc-btn"
                      data-size="sm"
                      data-variant={claudeMode === m ? 'primary' : 'default'}
                      onClick={() => setClaudeMode(m)}
                    >
                      {m === 'isolated' ? 'Isolated' : m === 'inherit' ? 'Inherit' : 'System'}
                    </button>
                  ))}
                </div>
                {claudeMode === 'inherit' && (
                  <select
                    className="vn-select"
                    value={claudeInherit}
                    onChange={(e) => setClaudeInherit(e.target.value)}
                  >
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        From: {p.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="vn-field">
                <span>Codex auth</span>
                <div className="vn-seg-row">
                  {(['isolated', 'inherit', 'system'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      className="vc-btn"
                      data-size="sm"
                      data-variant={codexMode === m ? 'primary' : 'default'}
                      onClick={() => setCodexMode(m)}
                    >
                      {m === 'isolated' ? 'Isolated' : m === 'inherit' ? 'Inherit' : 'System'}
                    </button>
                  ))}
                </div>
                {codexMode === 'inherit' && (
                  <select
                    className="vn-select"
                    value={codexInherit}
                    onChange={(e) => setCodexInherit(e.target.value)}
                  >
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        From: {p.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="vn-form-actions">
                <button
                  type="button"
                  className="vc-btn"
                  data-size="sm"
                  onClick={() => setCreating(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="vc-btn"
                  data-size="sm"
                  data-variant="primary"
                  disabled={!newName.trim()}
                >
                  Create profile
                </button>
              </div>
            </form>
          ) : (
            activeProfile && (
              <div className="vn-profile-detail">
                <div className="vn-detail-head">
                  <Shield size={13} />
                  <span>Harness credentials for “{activeProfile.name}”</span>
                </div>

                {HARNESS_LIST.map((h) => {
                  const cfg = activeProfile.harnesses[h.id];
                  const otherProfiles = profiles.filter((p) => p.id !== activeProfile.id);
                  return (
                    <div key={h.id} className="vn-harness-card">
                      <div className="vn-harness-row">
                        <span className="vn-harness-name">{h.label}</span>
                        {h.supportsIsolation ? (
                          <select
                            className="vn-select-sm"
                            value={
                              cfg.mode === 'inherit'
                                ? `inherit:${cfg.inheritFromProfileId || 'default'}`
                                : cfg.mode
                            }
                            onChange={(e) => {
                              const val = e.target.value;
                              if (val.startsWith('inherit:')) {
                                void onUpdateHarness(activeProfile.id, h.id, {
                                  mode: 'inherit',
                                  inheritFromProfileId: val.slice('inherit:'.length),
                                });
                              } else {
                                void onUpdateHarness(activeProfile.id, h.id, {
                                  mode: val as HarnessAuthMode,
                                });
                              }
                            }}
                          >
                            <option value="system">System default (~)</option>
                            <option value="isolated">Isolated directory</option>
                            {otherProfiles.map((op) => (
                              <option key={op.id} value={`inherit:${op.id}`}>
                                Inherit from {op.name}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="vn-badge-warn">OS Keychain (shared)</span>
                        )}
                      </div>
                      {h.id === 'claude' && activeMeta?.claudeConfigDir && (
                        <code className="vn-env-path">
                          CLAUDE_CONFIG_DIR={activeMeta.claudeConfigDir}
                        </code>
                      )}
                      {h.id === 'codex' && activeMeta?.codexHome && (
                        <code className="vn-env-path">CODEX_HOME={activeMeta.codexHome}</code>
                      )}
                      {h.id === 'agy' && (
                        <p className="vn-agy-note">
                          <Info size={12} />
                          <span>
                            {activeMeta?.agyNotice ||
                              'Antigravity (agy) stores OAuth in OS Keychain; isolated accounts require a container or GCP ADC.'}
                          </span>
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
}
