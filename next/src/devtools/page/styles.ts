/**
 * The colours are those of the panel in the dark: what is on the page cannot see its tokens, and looks the same on every page.
 * `clear` measures how much of the header the buttons of the window cover: Chromium tells by `env()`, a shell without it, such
 * as a WebKit one, by the two variables. What belongs to the agent is below the panel: nothing may cover its questions.
 */
const FONT = '-apple-system, BlinkMacSystemFont, Inter, "Segoe UI", sans-serif';
const MONO = 'ui-monospace, SFMono-Regular, Menlo, monospace';

export const STYLES = `
@media print { :host { display: none !important; } }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
button { margin: 0; font: inherit; cursor: pointer; }

.shell {
  position: fixed; z-index: 5; display: flex; overflow: hidden; pointer-events: auto; border: 1px solid #3d3d4a; border-radius: 12px;
  background: #111114; box-shadow: 0 18px 48px rgb(0 0 0 / 38%);
}
.shell[data-folded=true] { border-radius: 8px; }
.shell:not([data-dock=float])[data-folded=true] { border-radius: 10px 0 0 10px; border-right: 0; box-shadow: 0 8px 24px rgb(0 0 0 / 40%); }
.shell[data-dock=left][data-folded=true] { border-radius: 0 10px 10px 0; border-right: 1px solid #3d3d4a; border-left: 0; }
.shell:not([data-dock=float])[data-folded=false] { border: 0; border-radius: 0; box-shadow: none; }
.shell:not([data-dock=float])[data-folded=false]::before {
  content: ''; position: absolute; z-index: 1; top: 10px; bottom: 14px; width: 1px; pointer-events: none;
  background: linear-gradient(180deg, transparent, #3d3d4a 8%, #3d3d4a 90%, transparent);
}
.shell[data-dock=right]::before { left: 0; }
.shell[data-dock=left]::before { right: 0; }
.shell[data-glows=true] {
  border-color: rgb(159 201 184 / 95%) !important;
  box-shadow: 0 0 0 3px rgb(95 163 142 / 28%), 0 0 24px rgb(65 209 255 / 42%), 0 12px 32px rgb(0 0 0 / 45%) !important;
}
.shell[data-folded=true] { transition: box-shadow 220ms ease, border-color 220ms ease; }
.frame { flex: 1; width: 100%; height: 100%; border: 0; background: #111114; }
.crystal { position: relative; display: grid; place-items: center; width: 100%; height: 100%; padding: 0; border: 0; background: none; touch-action: none; }
.crystal svg { display: block; width: 22px; height: 22px; }
.crystal:focus-visible { outline: 2px solid #5fa38e; outline-offset: -3px; border-radius: 8px; }
.dot { position: absolute; top: 4px; right: 4px; width: 7px; height: 7px; border-radius: 50%; background: #5fa38e; }
.dot[data-badge=asks] { background: #f59e0b; }
.note {
  position: fixed; z-index: 7; transform: translateY(-50%); max-width: min(300px, 70vw); padding: 6px 10px; border: 1px solid #5fa38e; border-radius: 8px;
  background: #18181d; color: #f4f4f5; font: 12px/1.4 ${FONT}; box-shadow: 0 10px 30px rgb(0 0 0 / 45%);
}
.sorry { flex: 1; align-self: center; padding: 24px; color: #f4f4f5; font: 13px/1.5 ${FONT}; overflow-wrap: anywhere; }
.sorry-title { margin-bottom: 6px; font-weight: 600; }
.sorry-text { margin-bottom: 14px; color: #a1a1b0; }
.sorry-code { color: #9fc9b8; font: 12px ${MONO}; }
.sorry-button { margin-right: 8px; padding: 4px 12px; border: 1px solid #3d3d4a; border-radius: 6px; background: none; color: #f4f4f5; font-size: 12px; }
.keys { position: fixed; top: 0; left: 0; width: 1px; height: 1px; border: 0; opacity: 0; }
.pane { position: fixed; pointer-events: auto; cursor: crosshair; }
.grip { position: absolute; z-index: 5; touch-action: none; }
.grip[data-side=n], .grip[data-side=s] { left: 8px; right: 8px; height: 5px; cursor: ns-resize; }
.grip[data-side=e], .grip[data-side=w] { top: 8px; bottom: 8px; width: 5px; cursor: ew-resize; }
.grip[data-side=nw], .grip[data-side=ne], .grip[data-side=sw], .grip[data-side=se] { width: 10px; height: 10px; cursor: nwse-resize; }
.grip[data-side=ne], .grip[data-side=sw] { cursor: nesw-resize; }
.grip[data-side*=n] { top: 0; }
.grip[data-side*=s] { bottom: 0; }
.grip[data-side*=e] { right: 0; }
.grip[data-side*=w] { left: 0; }
.clear {
  position: absolute; visibility: hidden; box-sizing: content-box; width: 0; height: 0;
  padding-left: max(env(titlebar-area-x, 0px), var(--window-controls-inset-left, 0px));
  padding-top: max(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw), var(--window-controls-inset-right, 0px));
}
.ghost {
  position: fixed; border: 1.5px solid rgb(95 163 142 / 70%); border-radius: 12px; background: rgb(95 163 142 / 14%); box-shadow: 0 12px 32px rgb(95 163 142 / 25%);
}

.hint {
  position: fixed; z-index: 7; top: 14px; left: 50%; transform: translateX(-50%); display: inline-flex; align-items: center; gap: 10px; padding: 7px 12px; pointer-events: auto;
  border: 1px solid #5fa38e; border-radius: 999px; background: #18181d; color: #f4f4f5; font: 12px/1.35 ${FONT}; white-space: nowrap; box-shadow: 0 10px 30px rgb(0 0 0 / 45%);
}
.hint-done { padding: 3px 10px; border: 0; border-radius: 999px; background: #3b7f6b; color: #fff; font-size: 11px; font-weight: 600; }
.hint-cancel { padding: 2px 8px; border: 1px solid #3d3d4a; border-radius: 999px; background: none; color: #a1a1b0; font-size: 11px; }

.target, .picked, .area { position: fixed; border: 2px solid #5fa38e; border-radius: 4px; }
.target { background: rgb(95 163 142 / 14%); transition: all 40ms ease-out; }
.picked { border-color: #22c55e; background: rgb(34 197 94 / 12%); }
.number { position: absolute; top: -10px; left: -2px; padding: 1px 5px; border-radius: 999px; background: #15803d; color: #fff; font: 700 10px/1.3 ${MONO}; }
.name, .size { padding: 2px 6px; border: 1px solid #5fa38e; border-radius: 4px; background: #18181b; color: #f4f4f5; font: 11px/1.4 ${MONO}; white-space: nowrap; }
.name { position: fixed; z-index: 6; max-width: 60vw; overflow: hidden; text-overflow: ellipsis; box-shadow: 0 4px 12px rgb(0 0 0 / 35%); }
.dim { position: fixed; z-index: 6; inset: 0; pointer-events: auto; cursor: crosshair; touch-action: none; background: rgb(9 9 13 / 28%); }
.dim[data-drags=true] { background: none; }
.area { z-index: 6; box-shadow: 0 0 0 9999px rgb(9 9 13 / 42%); }
.size { position: absolute; right: 0; bottom: -26px; }

.agent-frame { position: fixed; inset: 0; opacity: 0; transition: opacity 300ms ease; box-shadow: inset 0 0 0 2.5px rgb(65 209 255 / 72%), inset 0 0 22px rgb(95 163 142 / 28%); }
.agent-ring { position: fixed; opacity: 0; border: 2px solid #41d1ff; border-radius: 8px; background: rgb(65 209 255 / 12%); box-shadow: 0 0 0 4px rgb(95 163 142 / 20%); transition: all 140ms cubic-bezier(.22, 1, .36, 1); }
.agent-cursor {
  position: fixed; top: 0; left: 0; z-index: 4; display: flex; align-items: flex-start; gap: 2px; opacity: 0;
  filter: drop-shadow(0 4px 12px rgb(0 0 0 / 50%)); transition: transform 160ms cubic-bezier(.22, 1, .36, 1), opacity 180ms ease;
}
.agent-cursor svg { flex: none; }
.agent-doing { margin: 16px 0 0 -4px; padding: 2px 8px; border-radius: 999px; background: linear-gradient(120deg, #3b82f6, #5fa38e); color: #fff; font: 600 11px/1.45 ${FONT}; white-space: nowrap; box-shadow: 0 3px 12px rgb(59 130 246 / 50%); }
.agent-frame[data-here=true], .agent-ring[data-here=true], .agent-cursor[data-here=true] { opacity: 1; }
.agent-ripple { position: fixed; z-index: 4; width: 28px; height: 28px; border: 2.5px solid #41d1ff; border-radius: 50%; background: rgb(95 163 142 / 28%); animation: ripple 320ms cubic-bezier(.16, 1, .3, 1) forwards; }
@keyframes ripple { from { transform: translate(-50%, -50%) scale(.25); opacity: .95; } to { transform: translate(-50%, -50%) scale(2.8); opacity: 0; } }
@media (prefers-reduced-motion: reduce) { * { transition-duration: 1ms !important; animation-duration: 1ms !important; } }
`;
