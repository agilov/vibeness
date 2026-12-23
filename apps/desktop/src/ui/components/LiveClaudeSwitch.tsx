import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../api';
import { Switch } from '@vibeness/ui/primitives';

/** Lets a session stay open in Claude Code and in Vibeness at the same time. */
export function LiveClaudeSwitch() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);

  const request = useCallback(async (init?: RequestInit) => {
    const res = await apiFetch('/live-sessions', init);
    const data = (await res.json()) as { enabled?: boolean; error?: string };
    if (res.ok) setEnabled(data.enabled ?? false);
    setError(res.ok ? null : (data.error ?? 'Something went wrong'));
  }, []);
  useEffect(() => void request(), [request]);
  if (enabled === null) return null;

  return (
    <div className="vn-live-switch">
      <div>
        <div className="vn-live-switch-title">Chat with open Claude Code sessions</div>
        <p>
          Sessions you have open in Claude Code show up in the sidebar. Open one to follow it here and write to
          it from both places. Adds a hook to the settings of Claude Code; turning this off removes it.
        </p>
        {error && <p role="alert">{error}</p>}
      </div>
      <Switch
        checked={enabled}
        onCheckedChange={(value) =>
          void request({
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled: value }),
          })
        }
        aria-label="Chat with open Claude Code sessions"
      />
    </div>
  );
}
