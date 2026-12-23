import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { type ITheme, Terminal } from '@xterm/xterm';
import { Plus, RotateCw, TerminalSquare, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { TerminalSessionInfo } from '../../server/terminal';
import { useTheme } from '@vibeness/ui/theme';
import { apiFetch, apiSubscribeSse } from '../api';
import type { SseSubscription } from '../host-transport';

interface TerminalDrawerProps {
  open: boolean;
  hostId?: string;
  hostName?: string;
  profileId: string;
  profileName: string;
  profileColor: string;
  cwd: string;
  /** Optional command to automatically run when a new terminal opens (e.g. `claude login`) */
  pendingCommand?: { id: number; command: string } | null;
  onPendingCommandConsumed?: () => void;
  onClose: () => void;
}

/** xterm.js draws on a canvas, so it gets the --term-* tokens of the theme as values. */
function terminalTheme(): ITheme {
  const styles = getComputedStyle(document.documentElement);
  const token = (name: string) => styles.getPropertyValue(`--term-${name}`).trim();
  return {
    background: token('bg'),
    foreground: token('fg'),
    cursor: token('cursor'),
    cursorAccent: token('bg'),
    selectionBackground: token('selection'),
    black: token('black'),
    red: token('red'),
    green: token('green'),
    yellow: token('yellow'),
    blue: token('blue'),
    magenta: token('magenta'),
    cyan: token('cyan'),
    white: token('white'),
    brightBlack: token('bright-black'),
    brightRed: token('bright-red'),
    brightGreen: token('bright-green'),
    brightYellow: token('bright-yellow'),
    brightBlue: token('bright-blue'),
    brightMagenta: token('bright-magenta'),
    brightCyan: token('bright-cyan'),
    brightWhite: token('bright-white'),
  };
}

export function TerminalDrawer({
  open,
  hostId = 'local',
  hostName,
  profileId,
  profileName,
  profileColor,
  cwd,
  pendingCommand,
  onPendingCommandConsumed,
  onClose,
}: TerminalDrawerProps) {
  const [sessions, setSessions] = useState<TerminalSessionInfo[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [height, setHeight] = useState<number>(260);
  const [creating, setCreating] = useState(false);

  const hostRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const esRef = useRef<SseSubscription | null>(null);
  const activeIdRef = useRef<string | null>(null);
  activeIdRef.current = activeId;

  const theme = useTheme();
  useEffect(() => {
    if (termRef.current) termRef.current.options.theme = terminalTheme();
  }, [theme]);

  const createSession = useCallback(
    async () => {
      setCreating(true);
      try {
        const cols = termRef.current?.cols || 100;
        const rows = termRef.current?.rows || 20;
        const res = await apiFetch('/terminal', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ profileId, cwd, cols, rows }),
        });
        if (!res.ok) return null;
        const data = (await res.json()) as { ok: boolean; session?: TerminalSessionInfo };
        if (!data.ok || !data.session) return null;
        const created = data.session;
        setSessions((prev) => [...prev, created]);
        setActiveId(created.id);
        return created;
      } finally {
        setCreating(false);
      }
    },
    [profileId, cwd],
  );

  const createSessionRef = useRef(createSession);
  createSessionRef.current = createSession;

  // Resolves to the session shown after opening; commands wait for it instead of starting their own.
  const readyRef = useRef<Promise<string | null>>(Promise.resolve(null));

  // Sync existing sessions on open or host switch; auto-create one if none exist
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    readyRef.current = (async () => {
      try {
        const res = await apiFetch('/terminal');
        if (!res.ok || cancelled) return null;
        const data = (await res.json()) as { ok: boolean; sessions: TerminalSessionInfo[] };
        if (cancelled) return null;
        const list = data.sessions || [];
        setSessions(list);
        if (list.length === 0) return (await createSessionRef.current())?.id ?? null;
        const shown = list.find((s) => s.id === activeIdRef.current) ?? list[list.length - 1];
        setActiveId(shown.id);
        return shown.id;
      } catch {
        return null;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, hostId]);

  // Execute a pending command (e.g. from "Open terminal in profile") exactly once
  const lastCommandIdRef = useRef<number | null>(null);
  useEffect(() => {
    if (!open || !pendingCommand || lastCommandIdRef.current === pendingCommand.id) return;
    lastCommandIdRef.current = pendingCommand.id;
    const send = async (id: string) => {
      // Give a shell that has just started time to print its prompt.
      await new Promise((resolve) => setTimeout(resolve, 250));
      const res = await apiFetch('/terminal/input', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, data: `${pendingCommand.command}\n` }),
      });
      return res.ok;
    };
    void (async () => {
      const ready = await readyRef.current;
      const id = activeIdRef.current ?? ready;
      if (!id || !(await send(id))) {
        const created = await createSessionRef.current();
        if (created) await send(created.id);
      }
      onPendingCommandConsumed?.();
    })();
  }, [open, pendingCommand, onPendingCommandConsumed]);

  // Initialize xterm instance once when drawer opens
  useEffect(() => {
    if (!open || !hostRef.current) return;
    if (termRef.current) {
      requestAnimationFrame(() => {
        fitRef.current?.fit();
        termRef.current?.focus();
      });
      return;
    }

    const term = new Terminal({
      theme: terminalTheme(),
      fontFamily: "'SF Mono', 'JetBrains Mono', ui-monospace, Menlo, monospace",
      fontSize: 13,
      lineHeight: 1.3,
      cursorBlink: true,
      cursorStyle: 'bar',
      scrollback: 5000,
      allowProposedApi: true,
    });
    const fitAddon = new FitAddon();
    const webLinksAddon = new WebLinksAddon();
    term.loadAddon(fitAddon);
    term.loadAddon(webLinksAddon);
    term.open(hostRef.current);

    termRef.current = term;
    fitRef.current = fitAddon;

    // One request at a time: parallel ones overtake each other and swap the letters.
    const typed: Array<{ id: string; data: string }> = [];
    let sending = false;
    const flush = async () => {
      if (sending) return;
      sending = true;
      while (typed.length > 0) {
        const { id, data } = typed.shift()!;
        let batch = data;
        while (typed[0]?.id === id) batch += typed.shift()!.data;
        await apiFetch('/terminal/input', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, data: batch }),
        }).catch(() => {});
      }
      sending = false;
    };
    const sendInput = term.onData((data) => {
      const id = activeIdRef.current;
      if (!id) return;
      typed.push({ id, data });
      void flush();
    });

    const syncResize = () => {
      try {
        fitAddon.fit();
        const id = activeIdRef.current;
        if (id && term.cols > 0 && term.rows > 0) {
          void apiFetch('/terminal/resize', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id, cols: term.cols, rows: term.rows }),
          });
        }
      } catch {
        // ignore fit errors when hidden
      }
    };

    const ro = new ResizeObserver(() => {
      requestAnimationFrame(syncResize);
    });
    ro.observe(hostRef.current);
    requestAnimationFrame(() => {
      syncResize();
      term.focus();
    });

    return () => {
      ro.disconnect();
      sendInput.dispose();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [open]);

  // Connect SSE stream for active terminal session
  useEffect(() => {
    if (!open || !activeId) return;
    esRef.current?.close();
    esRef.current = null;

    const term = termRef.current;
    if (term) {
      term.reset();
    }

    const es = apiSubscribeSse(`/terminal/stream?id=${encodeURIComponent(activeId)}`, {
      onMessage: (rawData) => {
        try {
          const msg = JSON.parse(rawData) as
            | { type: 'init'; info: TerminalSessionInfo; scrollback: string }
            | { type: 'data'; data: string }
            | { type: 'exit'; exitCode: number };

          if (msg.type === 'init') {
            if (msg.scrollback) termRef.current?.write(msg.scrollback);
            // Sync terminal dimensions right after connect
            requestAnimationFrame(() => {
              fitRef.current?.fit();
              const t = termRef.current;
              if (t && t.cols > 0 && t.rows > 0) {
                void apiFetch('/terminal/resize', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ id: activeId, cols: t.cols, rows: t.rows }),
                });
              }
              t?.focus();
            });
          } else if (msg.type === 'data') {
            termRef.current?.write(msg.data);
          } else if (msg.type === 'exit') {
            termRef.current?.write(`\r\n\x1b[90m[process exited with code ${msg.exitCode}]\x1b[0m\r\n`);
            setSessions((prev) =>
              prev.map((s) => (s.id === activeId ? { ...s, alive: false, exitCode: msg.exitCode } : s)),
            );
          }
        } catch {
          // ignore malformed frames
        }
      },
    });
    esRef.current = es;

    return () => {
      es.close();
      if (esRef.current === es) esRef.current = null;
    };
  }, [open, activeId, hostId]);

  const killSession = async (id: string) => {
    await apiFetch('/terminal/kill', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    setSessions((prev) => {
      const next = prev.filter((s) => s.id !== id);
      if (activeId === id) {
        setActiveId(next.length > 0 ? next[next.length - 1].id : null);
      }
      return next;
    });
  };

  const handleDragResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = height;
    const onMove = (ev: PointerEvent) => {
      const delta = startY - ev.clientY;
      const clamped = Math.max(150, Math.min(window.innerHeight - 160, startH + delta));
      setHeight(clamped);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  if (!open) return null;

  const activeSession = sessions.find((s) => s.id === activeId) ?? null;

  return (
    <section className="vn-term-drawer" style={{ height }} aria-label="Integrated terminal">
      <div
        className="vn-term-resize-handle"
        onPointerDown={handleDragResize}
        title="Drag to resize terminal"
      />
      <div className="vn-term-bar">
        <div className="vn-term-tabs">
          <span className="vn-term-title">
            <TerminalSquare size={12} />
            <span>Terminal</span>
          </span>
          {sessions.map((s, idx) => (
            <div
              key={s.id}
              className="vn-term-tab"
              data-active={s.id === activeId}
              onClick={() => setActiveId(s.id)}
              role="tab"
              aria-selected={s.id === activeId}
            >
              <span
                className="vn-profile-dot"
                style={{
                  background: s.profileId === profileId ? profileColor : '#8b5cf6',
                  width: 6,
                  height: 6,
                }}
              />
              <span className="vn-term-tab-label">
                {s.profileName} · {s.cwd.split('/').filter(Boolean).pop() || `sh ${idx + 1}`}
              </span>
              {!s.alive && <span className="vn-term-dead">exited</span>}
              <button
                type="button"
                className="vn-term-tab-close"
                title="Kill terminal"
                onClick={(e) => {
                  e.stopPropagation();
                  void killSession(s.id);
                }}
              >
                <X size={10} />
              </button>
            </div>
          ))}
          <button
            type="button"
            className="vn-term-icon-btn"
            onClick={() => void createSession()}
            disabled={creating}
            title={`New terminal in ${profileName} (${cwd})`}
          >
            <Plus size={12} />
          </button>
        </div>

        <div className="vn-term-actions">
          {activeSession && (
            <span className="vn-term-env-pill" title={`Running with ${activeSession.profileName} profile environment`}>
              env: {activeSession.profileName}
            </span>
          )}
          {activeSession && !activeSession.alive && (
            <button
              type="button"
              className="vn-term-icon-btn"
              onClick={() => void createSession()}
              title="Restart terminal"
            >
              <RotateCw size={12} />
            </button>
          )}
          <button
            type="button"
            className="vn-term-icon-btn"
            onClick={onClose}
            title="Hide terminal (Ctrl+`)"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      <div className="vn-term-viewport" ref={hostRef} />
    </section>
  );
}
