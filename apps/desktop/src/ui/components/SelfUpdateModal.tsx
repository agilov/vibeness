import { useEffect, useState } from 'react';
import { GitBranch, RefreshCw, RotateCcw, ShieldCheck, Sparkles, X } from 'lucide-react';
import type { SelfUpdateStatus } from '../../server/self-update';
import { apiFetch } from '../api';

interface SelfUpdateModalProps {
  onClose: () => void;
  onAgentMerge: (repoRoot: string, prompt: string) => void;
  onCustomizeApp: (repoRoot: string) => void;
}

export function SelfUpdateModal({
  onClose,
  onAgentMerge,
  onCustomizeApp,
}: SelfUpdateModalProps) {
  const [status, setStatus] = useState<SelfUpdateStatus | null>(null);
  const [mergePrompt, setMergePrompt] = useState('');
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const loadStatus = async (fetchRemote = false) => {
    setLoading(true);
    setNotice(null);
    try {
      const res = await apiFetch(
        fetchRemote ? '/self-update/status?fetch=1' : '/self-update/status',
      );
      if (res.ok) {
        const data = (await res.json()) as {
          status: SelfUpdateStatus;
          agentMergePrompt: string;
        };
        setStatus(data.status);
        setMergePrompt(data.agentMergePrompt);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadStatus(false);
  }, []);

  const handleCheckpoint = async () => {
    const res = await apiFetch('/self-update/checkpoint', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'safe' }),
    });
    const data = (await res.json()) as { ok: boolean; tag?: string; error?: string };
    setNotice(data.ok ? `Checkpoint created: ${data.tag}` : data.error || 'Checkpoint failed');
    await loadStatus(false);
  };

  const handleRollback = async () => {
    const res = await apiFetch('/self-update/rollback', { method: 'POST' });
    const data = (await res.json()) as { ok: boolean; tag?: string; error?: string };
    setNotice(data.ok ? `Rolled back to ${data.tag}` : data.error || 'Rollback failed');
    await loadStatus(false);
  };

  return (
    <div className="vn-modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="vn-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Customize & Self-Update Vibeness"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="vn-modal-head">
          <div className="vn-modal-title-wrap">
            <GitBranch size={15} />
            <h2>Customize &amp; Agent Updates</h2>
          </div>
          <button type="button" className="vc-close-btn" onClick={onClose} aria-label="Close">
            <X size={14} />
          </button>
        </div>

        <div className="vn-modal-body vn-update-body">
          <p className="vn-update-lead">
            Vibeness runs its UI and Bun core straight from source. Customize anything with your
            agent — and when upstream updates land on GitHub, let your agent read the diff and
            merge only what you want.
          </p>

          {status && (
            <div className="vn-status-card">
              <div className="vn-status-line">
                <span>Source repo</span>
                <code>{status.repoRoot}</code>
              </div>
              <div className="vn-status-line">
                <span>Branch / HEAD</span>
                <code>
                  {status.branch || '—'} @ {status.headShort || 'uncommitted'}
                </code>
              </div>
              <div className="vn-status-line">
                <span>Local customizations</span>
                <span>
                  {status.hasLocalCustomizations
                    ? `${status.modifiedFiles.length} modified file(s)`
                    : 'Clean'}
                </span>
              </div>
              <div className="vn-status-line">
                <span>Last Safe Mode checkpoint</span>
                <code>{status.lastCheckpoint || 'None yet'}</code>
              </div>
            </div>
          )}

          {notice && <div className="vn-notice">{notice}</div>}

          <div className="vn-update-actions">
            {status && !status.isCustomBranch && (
              <button
                type="button"
                className="vc-btn"
                data-size="sm"
                data-variant="primary"
                onClick={async () => {
                  const res = await apiFetch('/self-update/custom-branch', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ branch: 'custom' }),
                  });
                  const d = (await res.json()) as { ok: boolean; branch?: string; error?: string };
                  setNotice(
                    d.ok ? `Switched to custom branch: ${d.branch}` : d.error || 'Failed to switch branch',
                  );
                  await loadStatus(false);
                }}
              >
                <GitBranch size={12} />
                <span>Start custom branch</span>
              </button>
            )}

            <button
              type="button"
              className="vc-btn"
              data-size="sm"
              onClick={() => void loadStatus(true)}
              disabled={loading}
            >
              <RefreshCw size={12} className={loading ? 'dt-spin' : ''} />
              <span>Check GitHub updates</span>
            </button>

            <button type="button" className="vc-btn" data-size="sm" onClick={() => void handleCheckpoint()}>
              <ShieldCheck size={12} />
              <span>Save Safe Checkpoint</span>
            </button>

            {status?.lastCheckpoint && (
              <button
                type="button"
                className="vc-btn"
                data-size="sm"
                data-variant="danger"
                onClick={() => void handleRollback()}
              >
                <RotateCcw size={12} />
                <span>Rollback</span>
              </button>
            )}
          </div>

          {status && status.upstreamCommits.length > 0 && (
            <div className="vn-commits-box">
              <div className="vn-commits-head">
                {status.behindCount} upstream update(s) available
              </div>
              {status.upstreamCommits.map((c) => (
                <div key={c.hash} className="vn-commit-row">
                  <code>{c.hash}</code>
                  <span>{c.subject}</span>
                </div>
              ))}
            </div>
          )}

          <div className="vn-update-footer">
            {status && (
              <>
                <button
                  type="button"
                  className="vc-btn"
                  data-size="md"
                  onClick={() => {
                    onCustomizeApp(status.repoRoot);
                    onClose();
                  }}
                >
                  <Sparkles size={13} />
                  <span>Customize Vibeness in Chat</span>
                </button>
                <button
                  type="button"
                  className="vc-btn"
                  data-size="md"
                  data-variant="primary"
                  onClick={() => {
                    onAgentMerge(status.repoRoot, mergePrompt);
                    onClose();
                  }}
                >
                  <GitBranch size={13} />
                  <span>Ask Agent to Review &amp; Merge Updates</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
