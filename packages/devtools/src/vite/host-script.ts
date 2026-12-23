import { API_BASE, PICKER_CHANNEL_NAME } from '../core/types.ts';

/**
 * Minimal, self-contained host script injected during `vite dev` only:
 * 1. Draggable & resizable isolated floating iframe window for the agent chat
 *    (lives on document.documentElement outside React's #root, so it survives
 *    React crashes and page reloads).
 * 2. OS-aware DOM element picker (Cmd+Click on macOS, Ctrl+Click on Windows/Linux
 *    for multi-select) that auto-collapses the chat while picking and expands it
 *    immediately afterwards.
 *
 * Every entry point and listener is wrapped in `try/catch` so it can never
 * break or interfere with the host application.
 */
export function getHostPickerScript(sessionToken: string): string {
  return `
(() => {
  try {
    if (window.self !== window.top) return;
    if (window.__VITE_CLAUDE_PICKER_INSTALLED__) return;
    window.__VITE_CLAUDE_PICKER_INSTALLED__ = true;

    const CHANNEL_NAME = ${JSON.stringify(PICKER_CHANNEL_NAME)};
    const SESSION_TOKEN = ${JSON.stringify(sessionToken)};
    const HOST_ORIGIN = window.location.origin;
    const STORAGE_KEY = '__vibeness_web_shell_state_v3__';
    const TAB_ID_KEY = '__vibeness_web_tab_id__';
    let hostTabId = '';
    try {
      hostTabId = sessionStorage.getItem(TAB_ID_KEY) || '';
      if (!hostTabId) {
        hostTabId = 'tab_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
        sessionStorage.setItem(TAB_ID_KEY, hostTabId);
      }
    } catch {
      hostTabId = 'tab_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
    }
    const isMac = /Mac|iPhone|iPad|iPod/i.test(
      (navigator.userAgentData && navigator.userAgentData.platform) ||
      navigator.platform ||
      navigator.userAgent ||
      ''
    );
    const modLabel = isMac ? '⌘+Click' : 'Ctrl+Click';
    const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL_NAME) : null;

    // ─── Floating Draggable & Resizable Isolated Iframe Shell ───
    const MIN_W = 320;
    const MIN_H = 360;
    const FOLDED_SIZE = 32;

    /**
     * What the user has chosen: sizes, and the distance to the nearest edges. The window may be too small
     * for it at the moment; that changes only what is shown, never what is remembered.
     */
    let wanted = null;
    let fittedTo = '';
    const viewport = () => window.innerWidth + 'x' + window.innerHeight;

    function loadShellState() {
      // A reload brings back this tab. A new window starts the way the last one was left.
      for (const storage of ['sessionStorage', 'localStorage']) {
        try {
          const saved = JSON.parse(window[storage].getItem(STORAGE_KEY));
          const sizes = saved && saved.wanted;
          if (!sizes || !['w', 'h', 'dockW', 'x', 'y'].every((k) => Number.isFinite(sizes[k]))) continue;
          wanted = sizes;
          return { ...place(sizes, saved.folded), dock: saved.dock, minimized: Boolean(saved.minimized), folded: Boolean(saved.folded) };
        } catch {}
      }
      const w = Math.min(430, Math.max(MIN_W, window.innerWidth - 32));
      const h = Math.min(580, Math.max(MIN_H, window.innerHeight - 96));
      return {
        x: Math.max(16, window.innerWidth - w - 20),
        y: Math.max(16, window.innerHeight - h - 68),
        w,
        h,
        minimized: true,
        folded: false,
      };
    }

    function measure(state) {
      const right = window.innerWidth - state.x - (state.folded ? FOLDED_SIZE : state.w);
      const bottom = window.innerHeight - state.y - (state.folded ? FOLDED_SIZE : state.h);
      return {
        w: state.w,
        h: state.h,
        dockW: state.dockW,
        x: right < state.x ? right : state.x,
        y: bottom < state.y ? bottom : state.y,
        fromRight: right < state.x,
        fromBottom: bottom < state.y,
      };
    }

    function place(sizes, folded) {
      const { w, h, dockW, x, y, fromRight, fromBottom } = sizes;
      return {
        w,
        h,
        dockW,
        x: fromRight ? window.innerWidth - x - (folded ? FOLDED_SIZE : w) : x,
        y: fromBottom ? window.innerHeight - y - (folded ? FOLDED_SIZE : h) : y,
      };
    }

    const shellState = loadShellState();
    if (typeof shellState.folded !== 'boolean') shellState.folded = false;
    if (shellState.dock !== 'left' && shellState.dock !== 'right' && shellState.dock !== 'float') {
      shellState.dock = 'float';
    }
    if (typeof shellState.dockW !== 'number' || !Number.isFinite(shellState.dockW)) {
      shellState.dockW = 400;
    }
    const SIDE_TAB_W = 34;
    const SIDE_TAB_H = 38;
    let isResizingShell = false;
    let autoCollapsedForPicker = false;
    let shellEl = null;
    let iframeEl = null;
    let dragBarEl = null;
    let leftWrapEl = null;
    let titleGroupEl = null;
    let headerActionsEl = null;
    let starWrapEl = null;
    let dockBtnIconEl = null;
    let minBtnIconEl = null;
    let minBtnLabelEl = null;
    let closeBtnEl = null;
    let dockMenuEl = null;
    let foldGlowTimer = null;
    let autoCollapsedForArea = false;
    const origHtmlBoxSizing = document.documentElement.style.boxSizing;
    const origHtmlPaddingLeft = document.documentElement.style.paddingLeft;
    const origHtmlPaddingRight = document.documentElement.style.paddingRight;
    const origHtmlTransition = document.documentElement.style.transition;

    const DOCK_ICONS = {
      float: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><rect x="12" y="12" width="6" height="6" rx="1"/></svg>',
      left: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/></svg>',
      right: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M15 3v18"/></svg>',
    };
    const FOLD_ICONS = {
      float: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12h14"/></svg>',
      left: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>',
      right: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>',
    };

    function applyHostPageDockInset() {
      try {
        const docEl = document.documentElement;
        const dock = shellState.dock;
        const activeSide = !shellState.minimized && !shellState.folded && (dock === 'left' || dock === 'right');
        if (!isResizingShell) {
          docEl.style.transition = (origHtmlTransition ? origHtmlTransition + ', ' : '') + 'padding-left 180ms cubic-bezier(0.22, 1, 0.36, 1), padding-right 180ms cubic-bezier(0.22, 1, 0.36, 1)';
        } else {
          docEl.style.transition = origHtmlTransition;
        }
        if (activeSide) {
          docEl.style.boxSizing = 'border-box';
          docEl.style.paddingLeft = dock === 'left' ? shellState.dockW + 'px' : origHtmlPaddingLeft;
          docEl.style.paddingRight = dock === 'right' ? shellState.dockW + 'px' : origHtmlPaddingRight;
        } else {
          docEl.style.boxSizing = origHtmlBoxSizing;
          docEl.style.paddingLeft = origHtmlPaddingLeft;
          docEl.style.paddingRight = origHtmlPaddingRight;
        }
      } catch {}
    }

    function saveShellState() {
      // Folded only to let the user pick something on the page: that is not where they left it.
      const folded = Boolean(shellState.folded) && !autoCollapsedForPicker && !autoCollapsedForArea;
      const saved = JSON.stringify({ dock: shellState.dock, minimized: shellState.minimized, folded, wanted });
      for (const storage of ['sessionStorage', 'localStorage']) {
        try {
          window[storage].setItem(STORAGE_KEY, saved);
        } catch {}
      }
    }

    function clampShellState() {
      // Another window size: start again from what the user wanted. Otherwise the user has just changed it.
      const resized = fittedTo !== viewport();
      if (resized && wanted) Object.assign(shellState, place(wanted, shellState.folded));
      const maxW = Math.max(MIN_W, window.innerWidth - 16);
      const maxH = Math.max(MIN_H, window.innerHeight - 16);
      shellState.w = Math.min(maxW, Math.max(MIN_W, shellState.w));
      shellState.h = Math.min(maxH, Math.max(MIN_H, shellState.h));
      const maxDockW = Math.max(MIN_W, Math.floor(window.innerWidth * 0.65));
      shellState.dockW = Math.min(maxDockW, Math.max(MIN_W, shellState.dockW || 400));
      const effW = shellState.folded ? FOLDED_SIZE : shellState.w;
      const effH = shellState.folded ? FOLDED_SIZE : shellState.h;
      shellState.x = Math.min(Math.max(8, window.innerWidth - effW - 8), Math.max(8, shellState.x));
      shellState.y = Math.min(Math.max(8, window.innerHeight - effH - 8), Math.max(8, shellState.y));
      if (!resized || !wanted) wanted = measure(shellState);
      fittedTo = viewport();
    }

    function applyShellGeometry() {
      if (!shellEl) return;
      clampShellState();
      const isFolded = Boolean(shellState.folded);
      const dock = shellState.dock || 'float';
      const isSideDock = dock === 'left' || dock === 'right';
      shellEl.setAttribute('data-dock', dock);
      shellEl.setAttribute('data-folded', isFolded ? 'true' : 'false');

      if (isSideDock) {
        if (isFolded) {
          shellEl.style.top = '6px';
          shellEl.style.bottom = 'auto';
          shellEl.style.left = dock === 'left' ? '0px' : 'auto';
          shellEl.style.right = dock === 'right' ? '0px' : 'auto';
          shellEl.style.width = SIDE_TAB_W + 'px';
          shellEl.style.height = SIDE_TAB_H + 'px';
          shellEl.style.borderRadius = dock === 'left' ? '0 10px 10px 0' : '10px 0 0 10px';
          shellEl.style.border = '1px solid #3d3d4a';
          if (dock === 'left') shellEl.style.borderLeft = 'none';
          else shellEl.style.borderRight = 'none';
          shellEl.style.boxShadow = '0 8px 24px rgba(0, 0, 0, 0.4)';
        } else {
          shellEl.style.top = '0px';
          shellEl.style.bottom = '0px';
          shellEl.style.left = dock === 'left' ? '0px' : 'auto';
          shellEl.style.right = dock === 'right' ? '0px' : 'auto';
          shellEl.style.width = shellState.dockW + 'px';
          shellEl.style.height = '100vh';
          shellEl.style.borderRadius = '0px';
          // The edge towards the page is a line fading at its ends (the shell's ::before in header-css), as the app's panels have.
          shellEl.style.border = 'none';
          shellEl.style.boxShadow = 'none';
        }
      } else {
        shellEl.style.right = 'auto';
        shellEl.style.bottom = 'auto';
        shellEl.style.left = shellState.x + 'px';
        shellEl.style.top = shellState.y + 'px';
        shellEl.style.width = (isFolded ? FOLDED_SIZE : shellState.w) + 'px';
        shellEl.style.height = (isFolded ? FOLDED_SIZE : shellState.h) + 'px';
        shellEl.style.borderRadius = isFolded ? '8px' : '12px';
        shellEl.style.border = '1px solid #3d3d4a';
        shellEl.style.boxShadow = '0 18px 48px rgba(0, 0, 0, 0.38)';
      }

      shellEl.style.display = shellState.minimized ? 'none' : 'flex';
      if (iframeEl) {
        iframeEl.style.display = isFolded ? 'none' : 'block';
      }
      if (dragBarEl) {
        dragBarEl.style.height = isFolded ? (isSideDock ? SIDE_TAB_H : FOLDED_SIZE) + 'px' : '36px';
        // Unfolded, the padding comes from header-css: it keeps clear of the window's buttons.
        dragBarEl.style.padding = isFolded ? '0' : '';
        dragBarEl.style.justifyContent = isFolded ? 'center' : 'space-between';
        dragBarEl.style.cursor = isFolded ? 'pointer' : isSideDock ? 'default' : 'grab';
        dragBarEl.title = isFolded
          ? isSideDock
            ? 'Click to expand Vibeness Web DevTools'
            : 'Click to expand Vibeness Web DevTools · Drag to move'
          : '';
      }
      if (leftWrapEl) {
        leftWrapEl.style.flex = isFolded ? '0 0 auto' : '1';
        leftWrapEl.style.marginRight = isFolded ? '0' : '8px';
      }
      if (titleGroupEl) {
        titleGroupEl.style.display = isFolded ? 'none' : 'inline-flex';
      }
      if (headerActionsEl) {
        headerActionsEl.style.display = isFolded ? 'none' : 'inline-flex';
      }
      if (starWrapEl) {
        if (isFolded) {
          const edgeShiftX = dock === 'left' ? -1 : dock === 'right' ? 1 : 0;
          starWrapEl.style.transform = 'translate(' + edgeShiftX + 'px, -1px) scale(1.16)';
        } else {
          starWrapEl.style.transform = 'scale(1)';
        }
        starWrapEl.style.transition = 'transform 180ms ease';
      }
      if (dockBtnIconEl) {
        dockBtnIconEl.innerHTML = DOCK_ICONS[dock] || DOCK_ICONS.float;
      }
      if (minBtnIconEl) {
        minBtnIconEl.innerHTML = FOLD_ICONS[dock] || FOLD_ICONS.float;
      }
      if (minBtnLabelEl) {
        minBtnLabelEl.textContent = isSideDock ? 'Collapse' : 'Minimize';
      }
      if (closeBtnEl) {
        closeBtnEl.style.display = isSideDock ? 'none' : 'inline-flex';
      }
      if (dockMenuEl) {
        dockMenuEl.querySelectorAll('[data-dock-option]').forEach((item) => {
          item.setAttribute('data-selected', item.getAttribute('data-dock-option') === dock ? 'true' : 'false');
        });
      }
      const handles = shellEl.querySelectorAll('[data-vite-claude-picker^="resize-"]');
      handles.forEach((h) => {
        if (isFolded) {
          h.style.display = 'none';
          return;
        }
        const role = h.getAttribute('data-vite-claude-picker');
        if (dock === 'left') {
          h.style.display = role === 'resize-e' ? 'block' : 'none';
        } else if (dock === 'right') {
          h.style.display = role === 'resize-w' ? 'block' : 'none';
        } else {
          h.style.display = 'block';
        }
      });
      applyHostPageDockInset();
      saveShellState();
    }

    function setDockMode(nextDock) {
      if (nextDock !== 'float' && nextDock !== 'left' && nextDock !== 'right') return;
      shellState.dock = nextDock;
      shellState.folded = false;
      shellState.minimized = false;
      if (dockMenuEl) dockMenuEl.style.display = 'none';
      applyShellGeometry();
    }

    function pulseFoldedSquare() {
      if (!shellEl) return;
      if (foldGlowTimer) clearTimeout(foldGlowTimer);
      shellEl.style.transition = 'box-shadow 220ms ease, border-color 220ms ease';
      shellEl.style.borderColor = 'rgba(159, 201, 184, 0.95)';
      shellEl.style.boxShadow =
        '0 0 0 3px rgba(95, 163, 142, 0.28), 0 0 24px rgba(65, 209, 255, 0.42), 0 12px 32px rgba(0, 0, 0, 0.45)';
      foldGlowTimer = setTimeout(() => {
        foldGlowTimer = null;
        if (!shellEl) return;
        shellEl.style.borderColor = '#3d3d4a';
        shellEl.style.boxShadow = '0 18px 48px rgba(0, 0, 0, 0.38)';
      }, 950);
    }

    function setFolded(folded) {
      const next = Boolean(folded);
      const wasFolded = Boolean(shellState.folded);
      shellState.folded = next;
      applyShellGeometry();
      if (next && !wasFolded && !shellState.minimized) {
        pulseFoldedSquare();
      }
    }

    function findDevToolsDockTarget() {
      try {
        const isUsable = (r) =>
          r &&
          r.width >= 24 &&
          r.width <= 480 &&
          r.height >= 24 &&
          r.height <= 96 &&
          r.bottom > 0 &&
          r.right > 0 &&
          r.top < window.innerHeight &&
          r.left < window.innerWidth;

        const findInTree = (node) => {
          if (!node) return null;
          if (node.nodeType === 1) {
            if (node.hasAttribute('data-vite-claude-picker')) return null;
            const tag = node.tagName;
            if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'LINK' || tag === 'META') return null;

            const cs = getComputedStyle(node);
            if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.05) {
              return null;
            }
            const r = node.getBoundingClientRect();
            if (cs.pointerEvents !== 'none' && isUsable(r)) {
              return { el: node, rect: r };
            }
            if (node.shadowRoot) {
              const inShadow = findInTree(node.shadowRoot);
              if (inShadow) return inShadow;
            }
          }

          const children = node.children || [];
          for (const child of children) {
            const found = findInTree(child);
            if (found) return found;
          }
          return null;
        };

        const topLevelHosts = [
          ...Array.from(document.documentElement.children),
          ...Array.from(document.body ? document.body.children : []),
        ];
        for (const host of topLevelHosts) {
          if (
            host === document.head ||
            host === document.body ||
            host.id === 'root' ||
            host.hasAttribute('data-vite-claude-picker')
          ) {
            continue;
          }
          const tag = (host.tagName || '').toLowerCase();
          if (tag === 'script' || tag === 'style' || tag === 'link') continue;
          const found = findInTree(host);
          if (found) return found;
        }
      } catch {}

      return null;
    }

    function animateMinimizeToDock(fromRect) {
      try {
        const found = findDevToolsDockTarget();
        if (!found) return;
        const { el, rect: target } = found;

        const targetCx = target.left + target.width / 2;
        const targetCy = target.top + target.height / 2;

        // 1. Lightweight ghost frame shrinking & flying into the DevTools minimark
        if (fromRect && fromRect.width > 0 && fromRect.height > 0) {
          const ghost = document.createElement('div');
          ghost.setAttribute('data-vite-claude-picker', 'min-ghost');
          Object.assign(ghost.style, {
            position: 'fixed',
            zIndex: '2147483646',
            pointerEvents: 'none',
            left: fromRect.left + 'px',
            top: fromRect.top + 'px',
            width: fromRect.width + 'px',
            height: fromRect.height + 'px',
            borderRadius: '12px',
            border: '1.5px solid rgba(95, 163, 142, 0.7)',
            background: 'rgba(95, 163, 142, 0.14)',
            boxShadow: '0 12px 32px rgba(95, 163, 142, 0.25)',
            transformOrigin: 'center center',
            transform: 'translate(0px, 0px) scale(1)',
            opacity: '0.9',
            transition: 'transform 240ms cubic-bezier(0.32, 0, 0.22, 1), opacity 220ms ease, border-radius 240ms ease',
          });
          document.documentElement.appendChild(ghost);
          void ghost.offsetWidth;

          const fromCx = fromRect.left + fromRect.width / 2;
          const fromCy = fromRect.top + fromRect.height / 2;
          const dx = targetCx - fromCx;
          const dy = targetCy - fromCy;
          const scale = Math.max(0.08, Math.min(0.22, target.width / fromRect.width));

          ghost.style.transform = 'translate(' + dx + 'px, ' + dy + 'px) scale(' + scale + ')';
          ghost.style.borderRadius = '999px';
          ghost.style.opacity = '0';
          setTimeout(() => {
            try { ghost.remove(); } catch {}
          }, 270);
        }

        // 2. Trigger Vite DevTools' own hover state + gentle native glow on the icon itself for ~1s
        setTimeout(() => {
          try {
            const eventInit = { bubbles: true, cancelable: false, clientX: targetCx, clientY: targetCy };
            const interactiveTarget = (el.querySelector && el.querySelector('button, [role="button"]')) || el;

            try {
              interactiveTarget.dispatchEvent(new PointerEvent('pointerenter', { ...eventInit, bubbles: false }));
              interactiveTarget.dispatchEvent(new PointerEvent('pointerover', eventInit));
              interactiveTarget.dispatchEvent(new MouseEvent('mouseenter', { ...eventInit, bubbles: false }));
              interactiveTarget.dispatchEvent(new MouseEvent('mouseover', eventInit));
            } catch {}

            const prevFilter = el.style.filter;
            const prevTransition = el.style.transition;
            el.style.transition = (prevTransition ? prevTransition + ', ' : '') + 'filter 220ms ease';
            el.style.filter = 'drop-shadow(0 0 10px rgba(159, 201, 184, 0.85)) drop-shadow(0 0 18px rgba(65, 209, 255, 0.5))';

            setTimeout(() => {
              try {
                el.style.filter = prevFilter;
                interactiveTarget.dispatchEvent(new PointerEvent('pointerleave', { ...eventInit, bubbles: false }));
                interactiveTarget.dispatchEvent(new PointerEvent('pointerout', eventInit));
                interactiveTarget.dispatchEvent(new MouseEvent('mouseleave', { ...eventInit, bubbles: false }));
                interactiveTarget.dispatchEvent(new MouseEvent('mouseout', eventInit));
                setTimeout(() => {
                  try { el.style.transition = prevTransition; } catch {}
                }, 260);
              } catch {}
            }, 950);
          } catch {}
        }, 120);
      } catch {}
    }

    function setMinimized(minimized, animate = false) {
      const fromRect =
        minimized && animate && shellEl && !shellState.minimized
          ? shellEl.getBoundingClientRect()
          : null;
      shellState.minimized = minimized;
      applyShellGeometry();
      if (minimized && animate && fromRect) {
        animateMinimizeToDock(fromRect);
      }
    }

    function createFloatingShell() {
      shellEl = document.createElement('div');
      shellEl.setAttribute('data-vite-claude-picker', 'shell');
      Object.assign(shellEl.style, {
        position: 'fixed',
        zIndex: '2147483640',
        display: 'flex',
        flexDirection: 'column',
        borderRadius: '12px',
        overflow: 'hidden',
        border: '1px solid #3d3d4a',
        boxShadow: '0 18px 48px rgba(0, 0, 0, 0.38)',
        background: '#111114',
        fontFamily: '-apple-system, BlinkMacSystemFont, Inter, Segoe UI, sans-serif',
      });

      // Single unified Vibeness Web DevTools window header (draggable, no grab dots)
      const dragBar = document.createElement('div');
      dragBarEl = dragBar;
      dragBar.setAttribute('data-vite-claude-picker', 'drag-bar');
      Object.assign(dragBar.style, {
        height: '36px',
        flexShrink: '0',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        background: '#111114',
        position: 'relative',
        color: '#f1f1f5',
        fontSize: '13px',
        fontWeight: '600',
        letterSpacing: '-0.01em',
        cursor: 'grab',
        userSelect: 'none',
        touchAction: 'none',
      });

      // Scoped styles for single-row header:
      // - Static star icon (excluded from title highlight)
      // - Single session: hover smoothly reveals inline Rename & Delete buttons; inline rename input in header
      // - Multi session: clickable title + chevron dropdown
      // - Right side: smooth expanding New chat & Minimize buttons
      if (!document.querySelector('style[data-vite-claude-picker="header-css"]')) {
        const hdrStyle = document.createElement('style');
        hdrStyle.setAttribute('data-vite-claude-picker', 'header-css');
        hdrStyle.textContent = \`
          [data-vite-claude-picker="shell"][data-folded="false"]:is([data-dock="left"], [data-dock="right"])::before {
            content: '';
            position: absolute;
            top: 10px;
            bottom: 14px;
            width: 1px;
            z-index: 1;
            pointer-events: none;
            background: linear-gradient(180deg, transparent 0%, #3d3d4a 8%, #3d3d4a 90%, transparent 100%);
          }
          [data-vite-claude-picker="shell"][data-dock="right"]::before { left: 0; }
          [data-vite-claude-picker="shell"][data-dock="left"]::before { right: 0; }
          /* Under the header, the same line as above the panel's composer. #3d3d4a is the panel's
             --border-strong in the dark: this window is always dark and cannot see the panel's tokens. */
          /* Docked to the edge where the window has its own buttons over the page, the header keeps clear of
             them. The browser tells where they are through env(titlebar-area-*) (Chromium); a shell without
             it, such as a WebKit one, through --window-controls-inset-left / -right on the page's root. */
          [data-vite-claude-picker="drag-bar"] {
            padding: 0 10px 0 11px;
          }
          [data-vite-claude-picker="shell"][data-dock="left"] > [data-vite-claude-picker="drag-bar"] {
            padding-left: max(
              11px,
              calc(env(titlebar-area-x, 0px) + 10px),
              calc(var(--window-controls-inset-left, 0px) + 10px)
            );
          }
          [data-vite-claude-picker="shell"][data-dock="right"] > [data-vite-claude-picker="drag-bar"] {
            padding-right: max(
              10px,
              calc(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw) + 10px),
              calc(var(--window-controls-inset-right, 0px) + 10px)
            );
          }
          [data-vite-claude-picker="shell"][data-folded="false"] > [data-vite-claude-picker="drag-bar"]::after {
            content: '';
            position: absolute;
            left: 0;
            right: 0;
            bottom: 0;
            height: 1px;
            pointer-events: none;
            background: linear-gradient(90deg, transparent 0%, #3d3d4a 18%, #3d3d4a 82%, transparent 100%);
          }
          .vv-hdr-left {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            min-width: 0;
            flex: 1;
            margin-right: 8px;
          }
          .vv-hdr-star-wrap {
            position: relative;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            flex-shrink: 0;
            pointer-events: none;
          }
          .vv-hdr-title-group {
            display: inline-flex;
            align-items: center;
            min-width: 0;
            max-width: 100%;
            height: 26px;
            border-radius: 7px;
            transition: background 150ms ease;
          }
          .vv-hdr-title-group[data-mode='static'] {
            pointer-events: none;
          }
          .vv-hdr-title-group[data-mode='single'] {
            padding: 0 4px 0 6px;
          }
          [data-dragging='false'] .vv-hdr-title-group[data-mode='single']:hover {
            background: rgba(255, 255, 255, 0.07);
          }
          .vv-hdr-title-group[data-mode='multi'] {
            cursor: pointer;
          }
          .vv-hdr-title-btn {
            display: inline-flex;
            align-items: center;
            gap: 5px;
            min-width: 0;
            max-width: 100%;
            height: 26px;
            padding: 0 6px;
            border: none;
            border-radius: 7px;
            background: transparent;
            color: #f1f1f5;
            font-family: -apple-system, BlinkMacSystemFont, Inter, Segoe UI, sans-serif;
            font-size: 13px;
            font-weight: 600;
            letter-spacing: -0.01em;
            outline: none;
            transition: background 150ms ease;
          }
          .vv-hdr-title-group[data-mode='static'] .vv-hdr-title-btn,
          .vv-hdr-title-group[data-mode='single'] .vv-hdr-title-btn {
            padding: 0;
            cursor: default;
          }
          .vv-hdr-title-group[data-mode='multi'] .vv-hdr-title-btn {
            cursor: pointer;
          }
          .vv-hdr-title-group[data-mode='multi'] .vv-hdr-title-btn:hover,
          .vv-hdr-title-group[data-mode='multi'][data-open='true'] .vv-hdr-title-btn {
            background: rgba(255, 255, 255, 0.09);
          }
          .vv-hdr-title-btn:focus-visible {
            box-shadow: 0 0 0 1.5px rgba(95, 163, 142, 0.8);
          }
          .vv-hdr-title-text {
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
            min-width: 0;
          }
          .vv-hdr-chevron {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            flex-shrink: 0;
            color: #8b8b9e;
            transition: transform 160ms ease, color 150ms ease;
          }
          .vv-hdr-title-group[data-open='true'] .vv-hdr-chevron {
            transform: rotate(180deg);
            color: #d4d4e0;
          }
          .vv-hdr-single-actions-wrap {
            display: grid;
            grid-template-columns: 0fr;
            opacity: 0;
            margin-left: 0;
            flex-shrink: 0;
            transition:
              grid-template-columns 200ms cubic-bezier(0.22, 1, 0.36, 1),
              opacity 150ms ease,
              margin-left 200ms cubic-bezier(0.22, 1, 0.36, 1);
          }
          [data-dragging='false'] .vv-hdr-title-group[data-mode='single']:hover .vv-hdr-single-actions-wrap,
          .vv-hdr-title-group[data-mode='single']:focus-within .vv-hdr-single-actions-wrap {
            grid-template-columns: 1fr;
            opacity: 1;
            margin-left: 4px;
          }
          .vv-hdr-single-actions {
            display: inline-flex;
            align-items: center;
            gap: 1px;
            overflow: hidden;
          }
          .vv-hdr-mini-btn {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            width: 22px;
            height: 22px;
            border: none;
            border-radius: 5px;
            background: transparent;
            color: #9e9eb0;
            cursor: pointer;
            outline: none;
            padding: 0;
            transition: background 120ms ease, color 120ms ease;
          }
          .vv-hdr-mini-btn:hover {
            background: rgba(255, 255, 255, 0.1);
            color: #f4f4f8;
          }
          .vv-hdr-mini-btn[data-danger='true']:hover {
            background: rgba(239, 68, 68, 0.16);
            color: #f87171;
          }
          .vv-hdr-rename-input {
            width: 170px;
            max-width: 100%;
            height: 24px;
            padding: 0 7px;
            border-radius: 6px;
            border: 1px solid rgba(95, 163, 142, 0.85);
            background: #18181f;
            color: #f4f4f8;
            font-family: -apple-system, BlinkMacSystemFont, Inter, Segoe UI, sans-serif;
            font-size: 12.5px;
            font-weight: 500;
            outline: none;
            display: none;
          }
          .vv-hdr-actions {
            display: inline-flex;
            align-items: center;
            gap: 2px;
            flex-shrink: 0;
          }
          .vv-hdr-btn {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            height: 24px;
            padding: 0 6px;
            border: none;
            border-radius: 6px;
            background: transparent;
            color: #a1a1b0;
            font-family: -apple-system, BlinkMacSystemFont, Inter, Segoe UI, sans-serif;
            font-size: 11.5px;
            font-weight: 500;
            line-height: 1;
            cursor: pointer;
            outline: none;
            transition: background 160ms ease, color 160ms ease, padding 220ms cubic-bezier(0.22, 1, 0.36, 1);
          }
          .vv-hdr-btn:hover,
          .vv-hdr-btn[data-active='true'] {
            background: rgba(255, 255, 255, 0.09);
            color: #f4f4f8;
          }
          .vv-hdr-btn[data-active='true'] {
            color: #9fc9b8;
          }
          .vv-hdr-btn[data-new-tool-pulse='true'] {
            color: #d6ebe3;
            background: rgba(95, 163, 142, 0.22);
            animation: vv-tools-glow 1.35s ease-in-out infinite;
          }
          @keyframes vv-tools-glow {
            0%, 100% {
              box-shadow: 0 0 0 1px rgba(159, 201, 184, 0.45), 0 0 8px rgba(95, 163, 142, 0.35);
            }
            50% {
              box-shadow: 0 0 0 1px rgba(191, 220, 208, 0.9), 0 0 16px rgba(95, 163, 142, 0.72);
            }
          }
          .vv-new-tool-toast {
            position: absolute;
            top: 42px;
            right: 12px;
            z-index: 25;
            max-width: 268px;
            padding: 9px 11px;
            border-radius: 9px;
            border: 1px solid rgba(159, 201, 184, 0.5);
            background: rgba(20, 20, 26, 0.96);
            box-shadow: 0 12px 30px rgba(0, 0, 0, 0.48), 0 0 16px rgba(95, 163, 142, 0.24);
            color: #f4f4f5;
            text-align: left;
            cursor: pointer;
            display: none;
            flex-direction: column;
            gap: 3px;
            animation: vv-toast-in 180ms cubic-bezier(0.16, 1, 0.3, 1);
            transition: border-color 140ms ease, background 140ms ease, transform 140ms ease;
          }
          .vv-new-tool-toast:hover {
            border-color: rgba(191, 220, 208, 0.8);
            background: rgba(22, 30, 28, 0.98);
            transform: translateY(-1px);
          }
          .vv-new-tool-toast-head {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            font-size: 12px;
            font-weight: 600;
            color: #f4f4f5;
          }
          .vv-new-tool-toast-tag {
            font-size: 10px;
            font-weight: 600;
            color: #bfdcd0;
            text-transform: uppercase;
            letter-spacing: 0.04em;
            flex-shrink: 0;
          }
          .vv-new-tool-toast-desc {
            font-size: 11px;
            line-height: 1.38;
            color: #a1a1aa;
            display: -webkit-box;
            -webkit-line-clamp: 2;
            -webkit-box-orient: vertical;
            overflow: hidden;
          }
          .vv-dock-menu {
            position: absolute;
            top: 40px;
            right: 12px;
            z-index: 30;
            min-width: 148px;
            padding: 4px;
            border-radius: 9px;
            border: 1px solid rgba(255, 255, 255, 0.1);
            background: rgba(20, 20, 26, 0.98);
            box-shadow: 0 12px 30px rgba(0, 0, 0, 0.5);
            display: none;
            flex-direction: column;
            gap: 2px;
          }
          .vv-dock-opt {
            display: flex;
            align-items: center;
            gap: 8px;
            width: 100%;
            padding: 6px 8px;
            border: none;
            border-radius: 6px;
            background: transparent;
            color: #d4d4d8;
            font-size: 12px;
            font-weight: 500;
            text-align: left;
            cursor: pointer;
            transition: background 120ms ease, color 120ms ease;
          }
          .vv-dock-opt:hover {
            background: rgba(255, 255, 255, 0.08);
            color: #fff;
          }
          .vv-dock-opt[data-selected='true'] {
            background: rgba(95, 163, 142, 0.18);
            color: #dcefe8;
          }
          .vv-dock-opt-check {
            margin-left: auto;
            opacity: 0;
            color: #9fc9b8;
          }
          .vv-dock-opt[data-selected='true'] .vv-dock-opt-check {
            opacity: 1;
          }
          @keyframes vv-toast-in {
            from { opacity: 0; transform: translateY(-4px) scale(0.98); }
            to { opacity: 1; transform: translateY(0) scale(1); }
          }
          .vv-hdr-btn:focus-visible {
            box-shadow: 0 0 0 1.5px rgba(95, 163, 142, 0.8);
          }
          .vv-hdr-btn-icon {
            position: relative;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            flex-shrink: 0;
          }
          .vv-hdr-btn-label-wrap {
            display: grid;
            grid-template-columns: 0fr;
            opacity: 0;
            margin-left: 0;
            transition:
              grid-template-columns 220ms cubic-bezier(0.22, 1, 0.36, 1),
              opacity 160ms ease,
              margin-left 220ms cubic-bezier(0.22, 1, 0.36, 1);
          }
          .vv-hdr-btn-label {
            overflow: hidden;
            white-space: nowrap;
          }
          [data-dragging='false'] .vv-hdr-btn:hover {
            padding: 0 8px 0 6px;
          }
          [data-dragging='false'] .vv-hdr-btn:hover .vv-hdr-btn-label-wrap {
            grid-template-columns: 1fr;
            opacity: 1;
            margin-left: 5px;
          }
          .vv-hdr-dot {
            position: absolute;
            top: -2px;
            right: -3px;
            width: 6px;
            height: 6px;
            border-radius: 50%;
            background: #5fa38e;
            display: none;
            pointer-events: none;
          }
        \`;
        document.head.appendChild(hdrStyle);
      }

      dragBar.setAttribute('data-dragging', 'false');

      const leftWrap = document.createElement('div');
      leftWrapEl = leftWrap;
      leftWrap.className = 'vv-hdr-left';
      leftWrap.setAttribute('data-vite-claude-picker', 'header-left');

      // The Vibeness logo, the Phrygian cap, in the accent (its patina, each facet as light as in the logo)
      const starWrap = document.createElement('span');
      starWrapEl = starWrap;
      starWrap.className = 'vv-hdr-star-wrap';
      starWrap.innerHTML = \`<svg xmlns="http://www.w3.org/2000/svg" viewBox="140 116 554 580" width="19" height="19" aria-hidden="true"><defs><linearGradient id="vv-cap-band" x1="163" y1="600" x2="671" y2="450" gradientUnits="userSpaceOnUse"><stop stop-color="#4aaa95"/><stop offset=".55" stop-color="#82c8b9"/><stop offset="1" stop-color="#ddf0ec"/></linearGradient><linearGradient id="vv-cap-tail" x1="365" y1="0" x2="600" y2="0" gradientUnits="userSpaceOnUse"><stop stop-color="#ddf0ec" stop-opacity="0"/><stop offset="1" stop-color="#ddf0ec"/></linearGradient></defs><polygon points="222,184 364,139 532,232 314,282" fill="#c0e3dc" fill-opacity="0.62"/><polygon points="222,184 364,139 314,282" fill="#78c4b3" fill-opacity="0.38"/><polygon points="364,139 532,232 314,282" fill="#ecf6f4" fill-opacity="0.22"/><polygon points="222,184 160,283 210,314 314,282" fill="#52b39e" fill-opacity="0.62"/><polygon points="222,184 160,283 314,282" fill="#9fd5c9" fill-opacity="0.3"/><polygon points="314,282 532,232 606,392 470,443 390,362" fill="#6ebfae" fill-opacity="0.5"/><polygon points="314,282 390,362 200,536" fill="#367a6b" fill-opacity="0.78"/><polygon points="200,536 390,362 470,443 163,550" fill="#2b6256" fill-opacity="0.7"/><polygon points="390,362 532,232 545,410 470,443" fill="#91cfc1" fill-opacity="0.35"/><polygon points="671,504 598,612 365,648 313,628" fill="#3e8e7d" fill-opacity="0.62"/><polygon points="163,550 183,672 671,504 629,391" fill="url(#vv-cap-band)" fill-opacity="1"/><polygon points="470,443 629,391 550,525" fill="#eff8f6" fill-opacity="0.55"/><g stroke="#ddf0ec" stroke-opacity=".6" stroke-width="4.2"><path d="M532 232 200 536M532 232 545 410M364 139 314 282M629 391V518M163 550 313 628"/></g><g fill="none" stroke="#ddf0ec" stroke-width="11" stroke-linejoin="miter"><polyline points="222,184 364,139 532,232 314,282"/><polyline points="314,282 222,184"/><polyline points="222,184 160,283 210,314 314,282"/><polyline points="314,282 200,536"/><polyline points="222,184 550,525"/><polyline points="532,232 606,392"/><polyline points="550,525 629,391"/><polyline points="163,550 629,391 671,504 183,672 163,550"/><polyline points="671,504 598,612"/><path d="M598 612 365 648" stroke="url(#vv-cap-tail)" stroke-width="7.7"/></g></svg>\`;

      const threadsBadgeDot = document.createElement('span');
      threadsBadgeDot.className = 'vv-hdr-dot';
      threadsBadgeDot.setAttribute('data-vite-claude-picker', 'threads-dot');
      starWrap.appendChild(threadsBadgeDot);

      const titleGroup = document.createElement('div');
      titleGroupEl = titleGroup;
      titleGroup.className = 'vv-hdr-title-group';
      titleGroup.setAttribute('data-vite-claude-picker', 'title-group');
      titleGroup.setAttribute('data-mode', 'static');
      titleGroup.setAttribute('data-open', 'false');

      const titleBtn = document.createElement('button');
      titleBtn.type = 'button';
      titleBtn.className = 'vv-hdr-title-btn';
      titleBtn.setAttribute('data-vite-claude-picker', 'title-btn');

      const titleTextEl = document.createElement('span');
      titleTextEl.className = 'vv-hdr-title-text';
      titleTextEl.textContent = 'Vibeness Web DevTools';

      const titleChevron = document.createElement('span');
      titleChevron.className = 'vv-hdr-chevron';
      titleChevron.style.display = 'none';
      titleChevron.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';

      titleBtn.appendChild(titleTextEl);
      titleBtn.appendChild(titleChevron);

      // Single-session hover actions (Rename + Delete)
      const singleActionsWrap = document.createElement('div');
      singleActionsWrap.className = 'vv-hdr-single-actions-wrap';
      const singleActions = document.createElement('div');
      singleActions.className = 'vv-hdr-single-actions';

      const singleRenameBtn = document.createElement('button');
      singleRenameBtn.type = 'button';
      singleRenameBtn.className = 'vv-hdr-mini-btn';
      singleRenameBtn.setAttribute('aria-label', 'Rename session');
      singleRenameBtn.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/></svg>';

      const singleDeleteBtn = document.createElement('button');
      singleDeleteBtn.type = 'button';
      singleDeleteBtn.className = 'vv-hdr-mini-btn';
      singleDeleteBtn.setAttribute('data-danger', 'true');
      singleDeleteBtn.setAttribute('aria-label', 'Delete session');
      singleDeleteBtn.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>';

      singleActions.appendChild(singleRenameBtn);
      singleActions.appendChild(singleDeleteBtn);
      singleActionsWrap.appendChild(singleActions);

      // Inline rename input for single-session header editing
      const headerRenameInput = document.createElement('input');
      headerRenameInput.type = 'text';
      headerRenameInput.className = 'vv-hdr-rename-input';
      headerRenameInput.maxLength = 80;
      headerRenameInput.setAttribute('data-vite-claude-picker', 'rename-input');
      let headerRenameActive = false;

      const finishHeaderRename = (commit) => {
        if (!headerRenameActive) return;
        headerRenameActive = false;
        const val = headerRenameInput.value.trim();
        headerRenameInput.style.display = 'none';
        titleGroup.style.display = 'inline-flex';
        if (commit && val) {
          titleTextEl.textContent = val;
          try {
            iframeEl && iframeEl.contentWindow && iframeEl.contentWindow.postMessage({ type: 'vibeness-web:rename-thread', title: val }, HOST_ORIGIN);
          } catch {}
        }
      };

      headerRenameInput.addEventListener('pointerdown', (e) => e.stopPropagation());
      headerRenameInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          finishHeaderRename(true);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          finishHeaderRename(false);
        }
      });
      headerRenameInput.addEventListener('blur', () => finishHeaderRename(true));

      singleRenameBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
      singleRenameBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        headerRenameActive = true;
        headerRenameInput.value = titleTextEl.textContent || '';
        titleGroup.style.display = 'none';
        headerRenameInput.style.display = 'block';
        headerRenameInput.focus();
        headerRenameInput.select();
      });

      singleDeleteBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
      singleDeleteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        try {
          iframeEl && iframeEl.contentWindow && iframeEl.contentWindow.postMessage({ type: 'vibeness-web:request-delete-thread' }, HOST_ORIGIN);
        } catch {}
      });

      titleBtn.addEventListener('pointerdown', (e) => {
        if (titleGroup.getAttribute('data-mode') === 'multi') {
          e.stopPropagation();
        }
      });
      titleBtn.addEventListener('click', (e) => {
        if (titleGroup.getAttribute('data-mode') !== 'multi') return;
        e.stopPropagation();
        try {
          iframeEl && iframeEl.contentWindow && iframeEl.contentWindow.postMessage({ type: 'vibeness-web:toggle-threads' }, HOST_ORIGIN);
        } catch {}
      });

      titleGroup.appendChild(titleBtn);
      titleGroup.appendChild(singleActionsWrap);
      leftWrap.appendChild(starWrap);
      leftWrap.appendChild(titleGroup);
      leftWrap.appendChild(headerRenameInput);

      const headerActions = document.createElement('div');
      headerActionsEl = headerActions;
      headerActions.className = 'vv-hdr-actions';
      headerActions.setAttribute('data-vite-claude-picker', 'header-actions');

      const makeHeaderBtn = (role, labelText, svgHtml) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'vv-hdr-btn';
        btn.setAttribute('data-vite-claude-picker', role);
        btn.setAttribute('aria-label', labelText);

        const iconWrap = document.createElement('span');
        iconWrap.className = 'vv-hdr-btn-icon';
        iconWrap.innerHTML = svgHtml;

        const labelWrap = document.createElement('span');
        labelWrap.className = 'vv-hdr-btn-label-wrap';
        const labelSpan = document.createElement('span');
        labelSpan.className = 'vv-hdr-btn-label';
        labelSpan.textContent = labelText;
        labelWrap.appendChild(labelSpan);

        btn.appendChild(iconWrap);
        btn.appendChild(labelWrap);
        btn.addEventListener('pointerdown', (e) => e.stopPropagation());
        return { btn, iconWrap };
      };

      const { btn: newThreadBtn } = makeHeaderBtn(
        'new-thread-btn',
        'New chat',
        '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="M12 5v14"/></svg>',
      );
      newThreadBtn.style.display = 'none';
      newThreadBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        try {
          iframeEl && iframeEl.contentWindow && iframeEl.contentWindow.postMessage({ type: 'vibeness-web:new-thread' }, HOST_ORIGIN);
        } catch {}
      });

      const { btn: dockBtn, iconWrap: dockIconWrap } = makeHeaderBtn(
        'dock-btn',
        'Layout',
        DOCK_ICONS[shellState.dock] || DOCK_ICONS.float,
      );
      dockBtnIconEl = dockIconWrap;

      const dockMenu = document.createElement('div');
      dockMenuEl = dockMenu;
      dockMenu.className = 'vv-dock-menu';
      dockMenu.setAttribute('data-vite-claude-picker', 'dock-menu');
      dockMenu.setAttribute('role', 'menu');
      const dockItems = [
        { id: 'float', label: 'Floating window', icon: DOCK_ICONS.float },
        { id: 'left', label: 'Dock left', icon: DOCK_ICONS.left },
        { id: 'right', label: 'Dock right', icon: DOCK_ICONS.right },
      ];
      for (const item of dockItems) {
        const opt = document.createElement('button');
        opt.type = 'button';
        opt.className = 'vv-dock-opt';
        opt.setAttribute('role', 'menuitem');
        opt.setAttribute('data-dock-option', item.id);
        opt.setAttribute('data-selected', shellState.dock === item.id ? 'true' : 'false');
        opt.innerHTML =
          item.icon +
          '<span>' + item.label + '</span>' +
          '<svg class="vv-dock-opt-check" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
        opt.addEventListener('pointerdown', (e) => e.stopPropagation());
        opt.addEventListener('click', (e) => {
          e.stopPropagation();
          setDockMode(item.id);
        });
        dockMenu.appendChild(opt);
      }

      dockBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        dockMenu.style.display = dockMenu.style.display === 'flex' ? 'none' : 'flex';
      });
      window.addEventListener('pointerdown', (e) => {
        if (dockMenu.style.display === 'flex' && !dockMenu.contains(e.target) && !dockBtn.contains(e.target)) {
          dockMenu.style.display = 'none';
        }
      });

      const { btn: minBtn, iconWrap: minIconWrap } = makeHeaderBtn(
        'min-btn',
        'Minimize',
        FOLD_ICONS[shellState.dock] || FOLD_ICONS.float,
      );
      minBtnIconEl = minIconWrap;
      minBtnLabelEl = minBtn.querySelector('.vv-hdr-btn-label');
      minBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        autoCollapsedForPicker = false;
        setFolded(true);
      });

      const { btn: closeBtn } = makeHeaderBtn(
        'close-btn',
        'Hide',
        '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
      );
      closeBtnEl = closeBtn;
      closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        autoCollapsedForPicker = false;
        setMinimized(true, true);
      });

      window.addEventListener('message', (e) => {
        try {
          if (!e.data) return;
          if (iframeEl && e.source !== iframeEl.contentWindow) return;
          if (e.data.type !== 'vibeness-web:threads-badge') return;
          const mode = e.data.headerMode || 'static'; // 'static' | 'single' | 'multi'
          titleGroup.setAttribute('data-mode', mode);
          titleGroup.setAttribute('data-open', e.data.popoverOpen ? 'true' : 'false');
          if (!headerRenameActive) {
            titleTextEl.textContent =
              mode !== 'static' && e.data.activeTitle
                ? e.data.activeTitle
                : 'Vibeness Web DevTools';
          }
          titleChevron.style.display = mode === 'multi' ? 'inline-flex' : 'none';
          singleActionsWrap.style.display = mode === 'single' ? 'grid' : 'none';
          newThreadBtn.style.display = e.data.showNewBtn ? 'inline-flex' : 'none';
          if (e.data.waitingCount > 0) {
            threadsBadgeDot.style.display = 'block';
            threadsBadgeDot.style.background = '#f59e0b';
          } else if (e.data.runningCount > 0) {
            threadsBadgeDot.style.display = 'block';
            threadsBadgeDot.style.background = '#5fa38e';
          } else {
            threadsBadgeDot.style.display = 'none';
          }
        } catch {}
      });

      headerActions.appendChild(newThreadBtn);
      headerActions.appendChild(dockBtn);
      headerActions.appendChild(minBtn);
      headerActions.appendChild(closeBtn);

      dragBar.appendChild(leftWrap);
      dragBar.appendChild(headerActions);

      // Double-click on header bar folds the window into the 32x32 square tile
      dragBar.addEventListener('dblclick', (e) => {
        try {
          if (shellState.folded) return;
          const target = e.target;
          if (target && target.closest && target.closest('button, input')) return;
          e.preventDefault();
          autoCollapsedForPicker = false;
          setFolded(true);
        } catch {}
      });

      // Global Cmd+. / Ctrl+. shortcut (uses e.code === 'Period' so it works on RU & EN layouts)
      window.addEventListener('keydown', (e) => {
        try {
          const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
          if (!mod || e.altKey || e.shiftKey || e.code !== 'Period') return;
          e.preventDefault();
          autoCollapsedForPicker = false;
          if (shellState.minimized) {
            shellState.folded = false;
            setMinimized(false);
          } else {
            setFolded(!shellState.folded);
          }
        } catch {}
      });

      window.addEventListener('message', (e) => {
        try {
          if (!e.data || typeof e.data !== 'object') return;
          if (iframeEl && e.source !== iframeEl.contentWindow) return;
          if (e.data.type === 'vibeness-web:fold') {
            autoCollapsedForPicker = false;
            if (!shellState.minimized && !shellState.folded) setFolded(true);
          } else if (e.data.type === 'vibeness-web:toggle-fold') {
            autoCollapsedForPicker = false;
            if (shellState.minimized) {
              shellState.folded = false;
              setMinimized(false);
            } else {
              setFolded(!shellState.folded);
            }
          } else if (e.data.type === 'vibeness-web:capture-page-screenshot') {
            void handlePageScreenshotRequest();
          } else if (e.data.type === 'vibeness-web:capture-area-screenshot') {
            startAreaScreenshotCapture();
          }
        } catch {}
      });

      // Drag behavior (float mode) and single-click unfold (folded square or protruding side tab)
      dragBar.addEventListener('pointerdown', (e) => {
        try {
          if (e.button !== 0) return;
          if (shellState.dock !== 'float') {
            if (shellState.folded) {
              e.preventDefault();
              autoCollapsedForPicker = false;
              setFolded(false);
            }
            return;
          }
          e.preventDefault();
          dragBar.setAttribute('data-dragging', 'true');
          dragBar.style.cursor = 'grabbing';
          if (iframeEl) iframeEl.style.pointerEvents = 'none';
          const startX = e.clientX;
          const startY = e.clientY;
          const origX = shellState.x;
          const origY = shellState.y;
          let moved = false;

          const onMove = (ev) => {
            const dx = ev.clientX - startX;
            const dy = ev.clientY - startY;
            if (!moved && Math.hypot(dx, dy) >= 5) moved = true;
            if (moved) {
              shellState.x = origX + dx;
              shellState.y = origY + dy;
              applyShellGeometry();
            }
          };
          const onUp = () => {
            dragBar.setAttribute('data-dragging', 'false');
            dragBar.style.cursor = shellState.folded ? 'pointer' : 'grab';
            if (iframeEl) iframeEl.style.pointerEvents = 'auto';
            window.removeEventListener('pointermove', onMove, true);
            window.removeEventListener('pointerup', onUp, true);
            if (!moved && shellState.folded) {
              autoCollapsedForPicker = false;
              setFolded(false);
            }
          };
          window.addEventListener('pointermove', onMove, true);
          window.addEventListener('pointerup', onUp, true);
        } catch {}
      });

      // Isolated iframe
      iframeEl = document.createElement('iframe');
      iframeEl.src = '/devtools-panel.html?mode=floating&tabId=' + encodeURIComponent(hostTabId);
      iframeEl.title = 'Agent Chat Panel';
      iframeEl.allow = 'microphone; clipboard-read; clipboard-write';
      iframeEl.setAttribute('data-vite-claude-picker', 'iframe');
      Object.assign(iframeEl.style, {
        flex: '1',
        width: '100%',
        height: '100%',
        border: 'none',
        background: '#111114',
      });

      shellEl.appendChild(dragBar);
      shellEl.appendChild(dockMenu);
      shellEl.appendChild(iframeEl);

      // 8-direction resize handles
      const dirs = [
        { dir: 'n', style: { top: '0', left: '8px', right: '8px', height: '5px', cursor: 'ns-resize' } },
        { dir: 's', style: { bottom: '0', left: '8px', right: '8px', height: '5px', cursor: 'ns-resize' } },
        { dir: 'e', style: { top: '8px', bottom: '8px', right: '0', width: '5px', cursor: 'ew-resize' } },
        { dir: 'w', style: { top: '8px', bottom: '8px', left: '0', width: '5px', cursor: 'ew-resize' } },
        { dir: 'nw', style: { top: '0', left: '0', width: '10px', height: '10px', cursor: 'nwse-resize' } },
        { dir: 'ne', style: { top: '0', right: '0', width: '10px', height: '10px', cursor: 'nesw-resize' } },
        { dir: 'sw', style: { bottom: '0', left: '0', width: '10px', height: '10px', cursor: 'nesw-resize' } },
        { dir: 'se', style: { bottom: '0', right: '0', width: '12px', height: '12px', cursor: 'nwse-resize' } },
      ];

      for (const { dir, style } of dirs) {
        const handle = document.createElement('div');
        handle.setAttribute('data-vite-claude-picker', 'resize-' + dir);
        Object.assign(handle.style, {
          position: 'absolute',
          zIndex: '5',
          touchAction: 'none',
          ...style,
        });

        handle.addEventListener('pointerdown', (e) => {
          try {
            if (e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            if (iframeEl) iframeEl.style.pointerEvents = 'none';
            isResizingShell = true;
            const startX = e.clientX;
            const startY = e.clientY;
            const orig = { ...shellState };

            const onMove = (ev) => {
              const dx = ev.clientX - startX;
              const dy = ev.clientY - startY;
              if (shellState.dock === 'left' && dir === 'e') {
                shellState.dockW = Math.max(MIN_W, orig.dockW + dx);
              } else if (shellState.dock === 'right' && dir === 'w') {
                shellState.dockW = Math.max(MIN_W, orig.dockW - dx);
              } else {
                if (dir.includes('e')) shellState.w = Math.max(MIN_W, orig.w + dx);
                if (dir.includes('s')) shellState.h = Math.max(MIN_H, orig.h + dy);
                if (dir.includes('w')) {
                  const nextW = Math.max(MIN_W, orig.w - dx);
                  shellState.x = orig.x + (orig.w - nextW);
                  shellState.w = nextW;
                }
                if (dir.includes('n')) {
                  const nextH = Math.max(MIN_H, orig.h - dy);
                  shellState.y = orig.y + (orig.h - nextH);
                  shellState.h = nextH;
                }
              }
              applyShellGeometry();
            };

            const onUp = () => {
              isResizingShell = false;
              if (iframeEl) iframeEl.style.pointerEvents = 'auto';
              applyHostPageDockInset();
              window.removeEventListener('pointermove', onMove, true);
              window.removeEventListener('pointerup', onUp, true);
            };

            window.addEventListener('pointermove', onMove, true);
            window.addEventListener('pointerup', onUp, true);
          } catch {}
        });

        shellEl.appendChild(handle);
      }

      document.documentElement.appendChild(shellEl);
      applyShellGeometry();

      window.addEventListener('resize', () => {
        try {
          applyShellGeometry();
        } catch {}
      });
    }

    // ─── OS-Aware Multi-Select DOM Picker ───
    let active = false;
    let activeRequesterId = '';
    let overlay = null;
    let label = null;
    let hudEl = null;
    let pickedEntries = []; // { el, context, boxEl }

    function ensureOverlay() {
      if (!overlay || !overlay.isConnected) {
        overlay = document.createElement('div');
        overlay.setAttribute('data-vite-claude-picker', 'overlay');
        Object.assign(overlay.style, {
          position: 'fixed',
          zIndex: '2147483645',
          pointerEvents: 'none',
          border: '2px solid #5fa38e',
          background: 'rgba(95, 163, 142, 0.14)',
          borderRadius: '4px',
          boxSizing: 'border-box',
          transition: 'all 40ms ease-out',
          display: 'none',
        });
        document.documentElement.appendChild(overlay);
      }

      if (!label || !label.isConnected) {
        label = document.createElement('div');
        label.setAttribute('data-vite-claude-picker', 'label');
        Object.assign(label.style, {
          position: 'fixed',
          zIndex: '2147483646',
          pointerEvents: 'none',
          background: '#18181b',
          color: '#f4f4f5',
          border: '1px solid #5fa38e',
          borderRadius: '4px',
          padding: '2px 6px',
          fontSize: '11px',
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
          whiteSpace: 'nowrap',
          boxShadow: '0 4px 12px rgba(0, 0, 0, 0.35)',
          display: 'none',
        });
        document.documentElement.appendChild(label);
      }

      if (!hudEl || !hudEl.isConnected) {
        hudEl = document.createElement('div');
        hudEl.setAttribute('data-vite-claude-picker', 'hud');
        Object.assign(hudEl.style, {
          position: 'fixed',
          top: '14px',
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: '2147483647',
          display: 'none',
          alignItems: 'center',
          gap: '10px',
          padding: '7px 12px',
          borderRadius: '999px',
          background: '#18181d',
          color: '#f4f4f5',
          border: '1px solid #5fa38e',
          fontSize: '12px',
          fontFamily: '-apple-system, BlinkMacSystemFont, Inter, Segoe UI, sans-serif',
          boxShadow: '0 10px 30px rgba(0, 0, 0, 0.45)',
        });
        document.documentElement.appendChild(hudEl);
      }
    }

    function updateHud() {
      ensureOverlay();
      hudEl.style.display = 'inline-flex';
      hudEl.textContent = '';

      const text = document.createElement('span');
      text.setAttribute('data-vite-claude-picker', 'hud-text');
      if (pickedEntries.length === 0) {
        text.textContent = 'Pick element: Click to attach · ' + modLabel + ' for multi-select · Esc to cancel';
      } else {
        text.textContent = pickedEntries.length + ' selected · ' + modLabel + ' to add more · Click / Enter to insert';
      }
      hudEl.appendChild(text);

      if (pickedEntries.length > 0) {
        const doneBtn = document.createElement('button');
        doneBtn.type = 'button';
        doneBtn.setAttribute('data-vite-claude-picker', 'hud-done');
        doneBtn.textContent = 'Insert (' + pickedEntries.length + ')';
        Object.assign(doneBtn.style, {
          border: 'none',
          borderRadius: '999px',
          padding: '3px 10px',
          background: '#5fa38e',
          color: '#ffffff',
          fontSize: '11px',
          fontWeight: '600',
          cursor: 'pointer',
        });
        doneBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          commitPicked();
        });
        hudEl.appendChild(doneBtn);
      }

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.setAttribute('data-vite-claude-picker', 'hud-cancel');
      cancelBtn.textContent = 'Esc';
      Object.assign(cancelBtn.style, {
        border: '1px solid #3d3d4a',
        borderRadius: '999px',
        padding: '2px 8px',
        background: 'transparent',
        color: '#a1a1b0',
        fontSize: '11px',
        cursor: 'pointer',
      });
      cancelBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        cancelPicker();
      });
      hudEl.appendChild(cancelBtn);
    }

    function clearPickedBoxes() {
      for (const entry of pickedEntries) {
        if (entry.boxEl && entry.boxEl.parentNode) {
          entry.boxEl.parentNode.removeChild(entry.boxEl);
        }
      }
      pickedEntries = [];
    }

    function renderPickedBox(el, index) {
      const rect = el.getBoundingClientRect();
      const box = document.createElement('div');
      box.setAttribute('data-vite-claude-picker', 'picked-box');
      Object.assign(box.style, {
        position: 'fixed',
        left: rect.left + 'px',
        top: rect.top + 'px',
        width: rect.width + 'px',
        height: rect.height + 'px',
        zIndex: '2147483644',
        pointerEvents: 'none',
        border: '2px solid #22c55e',
        background: 'rgba(34, 197, 94, 0.12)',
        borderRadius: '4px',
        boxSizing: 'border-box',
      });

      const badge = document.createElement('span');
      badge.setAttribute('data-vite-claude-picker', 'picked-badge');
      badge.textContent = '#' + index;
      Object.assign(badge.style, {
        position: 'absolute',
        top: '-10px',
        left: '-2px',
        background: '#16a34a',
        color: '#ffffff',
        fontSize: '10px',
        fontWeight: '700',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        padding: '1px 5px',
        borderRadius: '999px',
      });
      box.appendChild(badge);
      document.documentElement.appendChild(box);
      return box;
    }

    function removeOverlay() {
      if (overlay) overlay.style.display = 'none';
      if (label) label.style.display = 'none';
      if (hudEl) hudEl.style.display = 'none';
      clearPickedBoxes();
    }

    function getReactComponentName(el) {
      try {
        const key = Object.keys(el).find(
          (k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$')
        );
        if (!key) return undefined;
        let fiber = el[key];
        while (fiber) {
          const type = fiber.type;
          if (typeof type === 'function') {
            return type.displayName || type.name || undefined;
          }
          if (type && typeof type === 'object' && typeof type.render === 'function') {
            return type.displayName || type.render.name || undefined;
          }
          fiber = fiber.return;
        }
      } catch {}
      return undefined;
    }

    // Where the element and the components around it were written, as stacks: the server reads them.
    function getSourceStacks(el) {
      const stacks = [];
      try {
        let node = el;
        let key;
        for (let i = 0; node && i < 6 && !key; i++) {
          key = Object.keys(node).find((k) => k.startsWith('__reactFiber$'));
          if (!key) node = node.parentElement;
        }
        let fiber = key ? node[key] : null;
        while (fiber && stacks.length < 6) {
          const stack = fiber._debugStack && (fiber._debugStack.stack || fiber._debugStack);
          const type = fiber.type;
          const name = typeof type === 'function' ? type.displayName || type.name : type && type.render && type.render.name;
          if (typeof stack === 'string') stacks.push({ name: stacks.length ? name || undefined : undefined, stack: stack.slice(0, 3000) });
          fiber = fiber._debugOwner;
        }
      } catch {}
      return stacks.length ? stacks : undefined;
    }

    function buildSelector(el) {
      try {
        if (el.id) return '#' + CSS.escape(el.id);
        const parts = [];
        let cur = el;
        let depth = 0;
        while (cur && cur.nodeType === 1 && depth < 5) {
          let seg = cur.tagName.toLowerCase();
          if (cur.id) {
            parts.unshift('#' + CSS.escape(cur.id));
            break;
          }
          if (typeof cur.className === 'string' && cur.className.trim()) {
            const cls = cur.className.trim().split(/\\s+/).slice(0, 2).map((c) => '.' + CSS.escape(c)).join('');
            seg += cls;
          }
          const parent = cur.parentElement;
          if (parent) {
            const siblings = Array.from(parent.children).filter((c) => c.tagName === cur.tagName);
            if (siblings.length > 1) {
              seg += ':nth-of-type(' + (siblings.indexOf(cur) + 1) + ')';
            }
          }
          parts.unshift(seg);
          cur = parent;
          depth++;
        }
        return parts.join(' > ');
      } catch {
        return el.tagName ? el.tagName.toLowerCase() : 'element';
      }
    }

    function extractContext(el) {
      const rect = el.getBoundingClientRect();
      const attrs = {};
      for (const attr of Array.from(el.attributes || [])) {
        if (attr.name === 'class' || attr.name === 'id' || attr.name === 'style') continue;
        if (Object.keys(attrs).length >= 12) break;
        attrs[attr.name] = attr.value.slice(0, 120);
      }

      const rawText = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim();
      const rawHtml = (el.outerHTML || '').replace(/\\s+/g, ' ').trim();

      return {
        id: 'el_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
        tagName: el.tagName,
        domId: el.id || undefined,
        className: typeof el.className === 'string' && el.className.trim() ? el.className.trim() : undefined,
        selector: buildSelector(el),
        reactComponent: getReactComponentName(el),
        sourceStacks: getSourceStacks(el),
        textPreview: rawText.slice(0, 280),
        htmlSnippet: rawHtml.slice(0, 800),
        attributes: attrs,
        rect: {
          width: rect.width,
          height: rect.height,
          top: rect.top,
          left: rect.left,
        },
        pageUrl: window.location.href,
      };
    }

    function isOwnOrDevToolsElement(el) {
      if (!el || el.nodeType !== 1) return true;
      if (el.closest && el.closest('[data-vite-claude-picker]')) return true;
      if (el.closest && (el.closest('#vite-devtools-dock') || el.closest('[data-vite-devtools]'))) {
        return true;
      }
      return false;
    }

    function updateHighlight(el) {
      ensureOverlay();
      const rect = el.getBoundingClientRect();
      overlay.style.display = 'block';
      overlay.style.left = rect.left + 'px';
      overlay.style.top = rect.top + 'px';
      overlay.style.width = rect.width + 'px';
      overlay.style.height = rect.height + 'px';

      const comp = getReactComponentName(el);
      const tag = el.tagName.toLowerCase();
      const idPart = el.id ? '#' + el.id : '';
      const badgeText = (comp ? '<' + comp + '> ' : '') + tag + idPart + ' · ' + Math.round(rect.width) + '×' + Math.round(rect.height);
      label.textContent = badgeText;
      label.style.display = 'block';
      const labelTop = Math.max(6, rect.top - 24);
      const labelLeft = Math.min(window.innerWidth - 220, Math.max(6, rect.left));
      label.style.top = labelTop + 'px';
      label.style.left = labelLeft + 'px';
    }

    function restoreChatIfAutoCollapsed() {
      if (autoCollapsedForPicker) {
        autoCollapsedForPicker = false;
        setFolded(false);
      } else {
        applyShellGeometry();
      }
    }

    function commitPicked() {
      const contexts = pickedEntries.map((e) => e.context);
      const reqId = activeRequesterId;
      stopPicker();
      restoreChatIfAutoCollapsed();
      if (contexts.length > 0) {
        channel && channel.postMessage({ type: 'picker:picked', requesterId: reqId, contexts });
      } else {
        channel && channel.postMessage({ type: 'picker:cancelled', requesterId: reqId });
      }
    }

    function cancelPicker() {
      const reqId = activeRequesterId;
      stopPicker();
      restoreChatIfAutoCollapsed();
      channel && channel.postMessage({ type: 'picker:cancelled', requesterId: reqId });
    }

    function onMouseMove(e) {
      try {
        if (!active) return;
        const target = e.target;
        if (!target || isOwnOrDevToolsElement(target)) return;
        updateHighlight(target);
      } catch {}
    }

    function onClick(e) {
      try {
        if (!active) return;
        const target = e.target;
        if (!target || isOwnOrDevToolsElement(target)) return;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();

        const isMulti = isMac ? e.metaKey : e.ctrlKey;
        const existingIdx = pickedEntries.findIndex((item) => item.el === target);

        if (isMulti) {
          if (existingIdx !== -1) {
            // Toggle off if already selected
            const [removed] = pickedEntries.splice(existingIdx, 1);
            if (removed.boxEl && removed.boxEl.parentNode) {
              removed.boxEl.parentNode.removeChild(removed.boxEl);
            }
            // Re-number badges
            pickedEntries.forEach((entry, i) => {
              const badge = entry.boxEl.querySelector('[data-vite-claude-picker="picked-badge"]');
              if (badge) badge.textContent = '#' + (i + 1);
            });
          } else {
            const context = extractContext(target);
            const boxEl = renderPickedBox(target, pickedEntries.length + 1);
            pickedEntries.push({ el: target, context, boxEl });
          }
          updateHud();
          return;
        }

        // Regular click: include clicked element (if not already in list) and finish!
        if (existingIdx === -1) {
          const context = extractContext(target);
          pickedEntries.push({ el: target, context, boxEl: null });
        }
        commitPicked();
      } catch {}
    }

    function onKeyDown(e) {
      try {
        if (!active) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          cancelPicker();
        } else if (e.key === 'Enter' && pickedEntries.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          commitPicked();
        }
      } catch {}
    }

    function startPicker(requesterId) {
      if (active) return;
      active = true;
      activeRequesterId = requesterId || '';
      clearPickedBoxes();

      // Auto-fold the floating chat in place so the user has an unobstructed view of the page
      if (!shellState.minimized && !shellState.folded) {
        autoCollapsedForPicker = true;
        setFolded(true);
      } else {
        applyShellGeometry();
      }

      document.documentElement.style.cursor = 'crosshair';
      updateHud();
      window.addEventListener('mousemove', onMouseMove, true);
      window.addEventListener('click', onClick, true);
      window.addEventListener('keydown', onKeyDown, true);
    }

    function stopPicker() {
      if (!active) return;
      active = false;
      activeRequesterId = '';
      document.documentElement.style.cursor = '';
      window.removeEventListener('mousemove', onMouseMove, true);
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('keydown', onKeyDown, true);
      removeOverlay();
    }

    if (channel) {
      channel.onmessage = (event) => {
        try {
          const msg = event.data;
          if (!msg || typeof msg !== 'object') return;
          if (msg.tabId && msg.tabId !== hostTabId) return;
          if (msg.type === 'picker:start') startPicker(msg.requesterId);
          else if (msg.type === 'picker:stop') {
            stopPicker();
            restoreChatIfAutoCollapsed();
          } else if (msg.type === 'shell:toggle') {
            autoCollapsedForPicker = false;
            if (shellState.minimized) {
              shellState.folded = false;
              setMinimized(false);
            } else {
              setMinimized(true, true);
            }
          } else if (msg.type === 'shell:minimize') {
            autoCollapsedForPicker = false;
            setMinimized(true, true);
          } else if (msg.type === 'shell:expand') {
            autoCollapsedForPicker = false;
            shellState.folded = false;
            setMinimized(false);
          }
        } catch {}
      };
    }

    createFloatingShell();

    // ─── Live Page MCP Bridge (Console, DOM, Actions & Clean Screenshots) ───
    const API_BASE = ${JSON.stringify(API_BASE)};
    const consoleBuffer = [];
    const MAX_LOGS = 100;

    function pushLog(level, args) {
      try {
        const text = Array.from(args)
          .map((a) => {
            if (a instanceof Error) return a.stack || a.message;
            if (typeof a === 'string') return a;
            try { return JSON.stringify(a); } catch { return String(a); }
          })
          .join(' ')
          .slice(0, 1000);
        consoleBuffer.push({ level, text, timestamp: Date.now() });
        if (consoleBuffer.length > MAX_LOGS) consoleBuffer.shift();
      } catch {}
    }

    for (const level of ['log', 'warn', 'error']) {
      const orig = console[level];
      if (typeof orig === 'function') {
        console[level] = function (...args) {
          pushLog(level, args);
          return orig.apply(this, args);
        };
      }
    }

    window.addEventListener('error', (ev) => {
      pushLog('error', [ev.error || ev.message || 'Uncaught error']);
    });
    window.addEventListener('unhandledrejection', (ev) => {
      pushLog('error', ['UnhandledRejection:', ev.reason]);
    });

    function shouldExcludeFromCapture(node) {
      if (!node || node.nodeType !== 1) return false;
      const el = node;
      if (el.hasAttribute && el.hasAttribute('data-vite-claude-picker')) return true;
      if (el.id === 'devframes-edge-panel' || el.id === 'devframes-anchor' || el.id === 'vite-devtools-dock') return true;
      if (el.hasAttribute && el.hasAttribute('data-vite-devtools')) return true;
      if (el.tagName && el.tagName.toLowerCase().includes('devframe')) return true;
      return false;
    }

    function getCleanHtml(target, maxLength) {
      const clone = target.cloneNode(true);
      if (clone.querySelectorAll) {
        for (const el of Array.from(clone.querySelectorAll('[data-vite-claude-picker], #devframes-edge-panel, #devframes-anchor, #vite-devtools-dock, [data-vite-devtools]'))) {
          el.remove();
        }
      }
      return (clone.outerHTML || '').replace(/\\s+/g, ' ').trim().slice(0, maxLength || 8000);
    }

    // ─── Animated Antigravity-Style Agent Cursor (Hover, Click Ripple, Active Frame) ───
    let agentCursorEl = null;
    let agentCursorTagEl = null;
    let agentHoverRingEl = null;
    let agentViewportFrameEl = null;
    let agentCursorPos = { x: Math.round(window.innerWidth * 0.5), y: Math.round(window.innerHeight * 0.5) };
    let lastHoveredByAgent = null;
    let cursorHideTimer = null;

    function ensureAgentCursor() {
      if (!document.querySelector('style[data-vite-claude-picker="cursor-styles"]')) {
        const st = document.createElement('style');
        st.setAttribute('data-vite-claude-picker', 'cursor-styles');
        st.textContent = \`
          @keyframes vv-click-ripple {
            0% { transform: translate(-50%, -50%) scale(0.25); opacity: 0.95; }
            100% { transform: translate(-50%, -50%) scale(2.8); opacity: 0; }
          }
          [data-vite-claude-picker="agent-frame"] {
            position: fixed;
            inset: 0;
            z-index: 2147483644;
            pointer-events: none;
            box-shadow: inset 0 0 0 2.5px rgba(65, 209, 255, 0.72), inset 0 0 22px rgba(95, 163, 142, 0.28);
            opacity: 0;
            transition: opacity 0.3s ease;
          }
          [data-vite-claude-picker="agent-cursor"] {
            position: fixed;
            top: 0;
            left: 0;
            z-index: 2147483647;
            pointer-events: none;
            opacity: 0;
            transition: transform 0.16s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.18s ease;
            will-change: transform, opacity;
            display: flex;
            align-items: flex-start;
            gap: 2px;
            filter: drop-shadow(0 4px 12px rgba(0, 0, 0, 0.5));
          }
          [data-vite-claude-picker="agent-cursor-tag"] {
            margin-top: 16px;
            margin-left: -4px;
            padding: 2px 8px;
            border-radius: 999px;
            font-size: 11px;
            font-weight: 600;
            letter-spacing: 0.01em;
            white-space: nowrap;
            font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
            color: #ffffff;
            background: linear-gradient(120deg, #3b82f6, #5fa38e);
            box-shadow: 0 3px 12px rgba(59, 130, 246, 0.5);
          }
          [data-vite-claude-picker="agent-hover-ring"] {
            position: fixed;
            z-index: 2147483645;
            pointer-events: none;
            border-radius: 8px;
            border: 2px solid #41d1ff;
            background: rgba(65, 209, 255, 0.12);
            box-shadow: 0 0 0 4px rgba(95, 163, 142, 0.2);
            opacity: 0;
            transition: all 0.14s cubic-bezier(0.22, 1, 0.36, 1);
            box-sizing: border-box;
          }
          [data-vite-claude-picker="agent-ripple"] {
            position: fixed;
            width: 28px;
            height: 28px;
            border-radius: 999px;
            border: 2.5px solid #41d1ff;
            background: rgba(95, 163, 142, 0.28);
            z-index: 2147483647;
            pointer-events: none;
            animation: vv-click-ripple 0.32s cubic-bezier(0.16, 1, 0.3, 1) forwards;
          }
        \`;
        (document.head || document.documentElement).appendChild(st);
      }

      if (!agentViewportFrameEl || !agentViewportFrameEl.isConnected) {
        agentViewportFrameEl = document.createElement('div');
        agentViewportFrameEl.setAttribute('data-vite-claude-picker', 'agent-frame');
        document.documentElement.appendChild(agentViewportFrameEl);
      }

      if (!agentHoverRingEl || !agentHoverRingEl.isConnected) {
        agentHoverRingEl = document.createElement('div');
        agentHoverRingEl.setAttribute('data-vite-claude-picker', 'agent-hover-ring');
        document.documentElement.appendChild(agentHoverRingEl);
      }

      if (!agentCursorEl || !agentCursorEl.isConnected) {
        agentCursorEl = document.createElement('div');
        agentCursorEl.setAttribute('data-vite-claude-picker', 'agent-cursor');
        agentCursorEl.innerHTML = \`
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <defs>
              <linearGradient id="vv-cursor-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stop-color="#41d1ff"/>
                <stop offset="100%" stop-color="#5fa38e"/>
              </linearGradient>
            </defs>
            <path d="M4 2L20 11.5L12.6 13.4L9.2 21L4 2Z" fill="url(#vv-cursor-grad)" stroke="#ffffff" stroke-width="1.6" stroke-linejoin="round"/>
          </svg>
        \`;
        agentCursorTagEl = document.createElement('span');
        agentCursorTagEl.setAttribute('data-vite-claude-picker', 'agent-cursor-tag');
        agentCursorTagEl.textContent = 'Vibeness';
        agentCursorEl.appendChild(agentCursorTagEl);
        agentCursorEl.style.transform = 'translate3d(' + agentCursorPos.x + 'px, ' + agentCursorPos.y + 'px, 0)';
        document.documentElement.appendChild(agentCursorEl);
        // Force layout so the very first glide animates smoothly instead of teleporting
        void agentCursorEl.offsetWidth;
      }
    }

    function scheduleCursorFade() {
      if (cursorHideTimer) clearTimeout(cursorHideTimer);
      cursorHideTimer = setTimeout(() => {
        if (agentCursorEl) agentCursorEl.style.opacity = '0';
        if (agentHoverRingEl) agentHoverRingEl.style.opacity = '0';
        if (agentViewportFrameEl) agentViewportFrameEl.style.opacity = '0';
      }, 2200);
    }

    function dispatchHoverChain(target, x, y) {
      const common = { bubbles: true, cancelable: true, clientX: x, clientY: y, view: window };
      if (lastHoveredByAgent && lastHoveredByAgent !== target && lastHoveredByAgent.isConnected) {
        try {
          lastHoveredByAgent.dispatchEvent(new PointerEvent('pointerout', common));
          lastHoveredByAgent.dispatchEvent(new PointerEvent('pointerleave', { ...common, bubbles: false }));
          lastHoveredByAgent.dispatchEvent(new MouseEvent('mouseout', common));
          lastHoveredByAgent.dispatchEvent(new MouseEvent('mouseleave', { ...common, bubbles: false }));
        } catch {}
      }
      try {
        target.dispatchEvent(new PointerEvent('pointerover', common));
        target.dispatchEvent(new PointerEvent('pointerenter', { ...common, bubbles: false }));
        target.dispatchEvent(new MouseEvent('mouseover', common));
        target.dispatchEvent(new MouseEvent('mouseenter', { ...common, bubbles: false }));
        target.dispatchEvent(new MouseEvent('mousemove', common));
      } catch {}
      lastHoveredByAgent = target;
    }

    async function glideAgentCursorTo(target, actionLabel) {
      ensureAgentCursor();
      if (agentCursorTagEl && actionLabel) {
        agentCursorTagEl.textContent = actionLabel;
      }
      if (agentViewportFrameEl) {
        agentViewportFrameEl.style.opacity = '1';
      }
      try {
        target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
      } catch {}
      await new Promise((r) => setTimeout(r, 80));

      const rect = target.getBoundingClientRect();
      const x = Math.round(rect.left + rect.width / 2);
      const y = Math.round(rect.top + rect.height / 2);

      agentCursorEl.style.opacity = '1';
      agentCursorPos = { x, y };
      agentCursorEl.style.transform = 'translate3d(' + x + 'px, ' + y + 'px, 0)';

      agentHoverRingEl.style.left = rect.left - 3 + 'px';
      agentHoverRingEl.style.top = rect.top - 3 + 'px';
      agentHoverRingEl.style.width = rect.width + 6 + 'px';
      agentHoverRingEl.style.height = rect.height + 6 + 'px';
      agentHoverRingEl.style.opacity = '1';

      await new Promise((r) => setTimeout(r, 170));
      dispatchHoverChain(target, x, y);
      scheduleCursorFade();
      return { x, y };
    }

    function playClickRipple(x, y) {
      const ripple = document.createElement('div');
      ripple.setAttribute('data-vite-claude-picker', 'agent-ripple');
      ripple.style.left = x + 'px';
      ripple.style.top = y + 'px';
      document.documentElement.appendChild(ripple);
      if (agentCursorEl) {
        agentCursorEl.style.transform = 'translate3d(' + x + 'px, ' + y + 'px, 0) scale(0.86)';
        setTimeout(() => {
          if (agentCursorEl) {
            agentCursorEl.style.transform = 'translate3d(' + x + 'px, ' + y + 'px, 0) scale(1)';
          }
        }, 120);
      }
      setTimeout(() => ripple.remove(), 460);
    }

    function findTargetElement(args, clickableOnly) {
      let target = args && args.selector ? document.querySelector(args.selector) : null;
      if (!target && args && args.text) {
        const needle = String(args.text).toLowerCase();
        const root = document.getElementById('root') || document.body;
        const query = clickableOnly
          ? 'button, a, [role="button"], input[type="submit"]'
          : 'button, a, [role="button"], article, section, div, h1, h2, h3, p, span';
        target =
          Array.from(root.querySelectorAll(query)).find(
            (el) =>
              !isOwnOrDevToolsElement(el) &&
              (el.innerText || el.textContent || '').toLowerCase().includes(needle),
          ) || null;
      }
      if (!target || isOwnOrDevToolsElement(target)) return null;
      return target;
    }

    async function executeBridgeTool(tool, args) {
      if (tool === 'page_get_console_logs') {
        const level = args && args.level ? args.level : 'all';
        const limit = args && typeof args.limit === 'number' ? args.limit : 50;
        const filtered = level === 'all' ? consoleBuffer : consoleBuffer.filter((l) => l.level === level);
        return { count: filtered.length, logs: filtered.slice(-limit) };
      }

      if (tool === 'page_get_update') {
        // Modules that have just been replaced render in the next moments.
        await new Promise((r) => setTimeout(r, 350));
        const overlay = document.querySelector('vite-error-overlay');
        const failure = overlay && overlay.shadowRoot && overlay.shadowRoot.querySelector('.message');
        const errors = consoleBuffer.filter((l) => l.level === 'error' && l.timestamp >= args.since).slice(-10);
        return {
          ok: !overlay && errors.length === 0,
          url: window.location.href,
          reloaded: performance.timeOrigin >= args.since,
          buildError: overlay ? ((failure && failure.textContent) || 'Vite shows an error').trim().slice(0, 1500) : undefined,
          newConsoleErrors: errors,
        };
      }

      if (tool === 'page_get_state') {
        const root = document.getElementById('root') || document.body;
        const interactives = Array.from(root.querySelectorAll('button, a, input, textarea, select, [role="button"]'))
          .filter((el) => !isOwnOrDevToolsElement(el))
          .slice(0, 40)
          .map((el) => {
            const r = el.getBoundingClientRect();
            return {
              tag: el.tagName.toLowerCase(),
              selector: buildSelector(el),
              reactComponent: getReactComponentName(el),
              text: (el.innerText || el.value || el.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 80),
              rect: { w: Math.round(r.width), h: Math.round(r.height), x: Math.round(r.left), y: Math.round(r.top) },
            };
          });
        const errorCount = consoleBuffer.filter((l) => l.level === 'error').length;
        return {
          url: window.location.href,
          title: document.title,
          viewport: { width: window.innerWidth, height: window.innerHeight },
          textPreview: (root.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 1500),
          interactiveElements: interactives,
          consoleErrors: errorCount,
        };
      }

      if (tool === 'page_get_dom') {
        const sel = args && args.selector ? args.selector : null;
        const target = sel ? document.querySelector(sel) : (document.getElementById('root') || document.body);
        if (!target) throw new Error('Element not found for selector: ' + sel);
        const r = target.getBoundingClientRect();
        return {
          selector: sel || buildSelector(target),
          reactComponent: getReactComponentName(target),
          sourceStacks: getSourceStacks(target),
          rect: { width: Math.round(r.width), height: Math.round(r.height), top: Math.round(r.top), left: Math.round(r.left) },
          html: getCleanHtml(target, args && args.maxLength),
        };
      }

      if (tool === 'page_hover') {
        const target = findTargetElement(args, false);
        if (!target) {
          throw new Error('Element not found to hover');
        }
        const pos = await glideAgentCursorTo(target, 'Hovering');
        return {
          hovered: buildSelector(target),
          text: (target.innerText || target.textContent || '').trim().slice(0, 120),
          position: pos,
        };
      }

      if (tool === 'page_click') {
        const target = findTargetElement(args, true);
        if (!target) {
          throw new Error('Clickable element not found');
        }
        const shortText = (target.innerText || target.textContent || '').trim().slice(0, 18);
        const pos = await glideAgentCursorTo(target, shortText ? 'Clicking ' + shortText : 'Clicking');
        playClickRipple(pos.x, pos.y);
        const beforeErrors = consoleBuffer.filter((l) => l.level === 'error').length;
        target.click();
        await new Promise((r) => setTimeout(r, 60));
        const newErrors = consoleBuffer.filter((l) => l.level === 'error').slice(beforeErrors);
        return {
          clicked: buildSelector(target),
          text: (target.innerText || target.textContent || '').trim().slice(0, 120),
          newConsoleErrors: newErrors,
        };
      }

      if (tool === 'page_type') {
        const target = args && args.selector ? document.querySelector(args.selector) : null;
        if (!target || isOwnOrDevToolsElement(target)) {
          throw new Error('Input element not found: ' + (args && args.selector));
        }
        const pos = await glideAgentCursorTo(target, 'Typing');
        playClickRipple(pos.x, pos.y);
        target.focus();
        const proto = target instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) setter.call(target, String(args.value ?? ''));
        else target.value = String(args.value ?? '');
        target.dispatchEvent(new Event('input', { bubbles: true }));
        target.dispatchEvent(new Event('change', { bubbles: true }));
        return { typedInto: buildSelector(target), value: target.value };
      }

      if (tool === 'page_scroll') {
        if (args && args.scrollToSelector) {
          const target = document.querySelector(args.scrollToSelector);
          if (!target || isOwnOrDevToolsElement(target)) {
            throw new Error('Element not found to scroll to: ' + args.scrollToSelector);
          }
          target.scrollIntoView({ behavior: 'smooth', block: 'center' });
          await new Promise((r) => setTimeout(r, 140));
          return {
            scrolledTo: buildSelector(target),
            scrollY: Math.round(window.scrollY),
            scrollHeight: document.documentElement.scrollHeight,
            viewportHeight: window.innerHeight,
          };
        }

        const dir = (args && args.direction) || 'down';
        const container = args && args.selector ? document.querySelector(args.selector) : null;
        if (args && args.selector && (!container || isOwnOrDevToolsElement(container))) {
          throw new Error('Scroll container not found: ' + args.selector);
        }

        if (container) {
          const step = typeof args.amount === 'number' ? args.amount : Math.round(container.clientHeight * 0.75);
          if (dir === 'top') container.scrollTo({ top: 0, behavior: 'smooth' });
          else if (dir === 'bottom') container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
          else container.scrollBy({ top: dir === 'up' ? -step : step, behavior: 'smooth' });
          await new Promise((r) => setTimeout(r, 140));
          return {
            container: buildSelector(container),
            scrollTop: Math.round(container.scrollTop),
            scrollHeight: container.scrollHeight,
            clientHeight: container.clientHeight,
            atBottom: container.scrollTop + container.clientHeight >= container.scrollHeight - 2,
          };
        }

        const step = typeof args?.amount === 'number' ? args.amount : Math.round(window.innerHeight * 0.75);
        if (dir === 'top') window.scrollTo({ top: 0, behavior: 'smooth' });
        else if (dir === 'bottom') window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
        else window.scrollBy({ top: dir === 'up' ? -step : step, behavior: 'smooth' });
        await new Promise((r) => setTimeout(r, 140));
        return {
          scrollY: Math.round(window.scrollY),
          scrollHeight: document.documentElement.scrollHeight,
          viewportHeight: window.innerHeight,
          atBottom: window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2,
        };
      }

      if (tool === 'page_screenshot') {
        const sel = args && args.selector ? args.selector : null;
        const target = sel ? document.querySelector(sel) : document.body;
        if (!target) throw new Error('Element not found for screenshot: ' + sel);

        const { domToPng } = await import('modern-screenshot');
        const bg = getComputedStyle(document.body).backgroundColor || '#111114';
        const dataUrl = await domToPng(target, {
          backgroundColor: bg === 'rgba(0, 0, 0, 0)' ? '#111114' : bg,
          scale: 1,
          filter: (node) => !shouldExcludeFromCapture(node),
        });
        const commaIdx = dataUrl.indexOf(',');
        const base64 = commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : dataUrl;
        const rect = target.getBoundingClientRect();
        return {
          base64,
          mimeType: 'image/png',
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          url: window.location.href,
        };
      }

      throw new Error('Unknown page tool: ' + tool);
    }

    // ─── User-Initiated Page & Area Screenshot Capture (Retina-safe, context-budgeted) ───
    const MAX_SCREENSHOT_DIM = 1280;
    let activeAreaCleanup = null;

    function resolvePageBackground() {
      const bodyBg = getComputedStyle(document.body).backgroundColor;
      if (bodyBg && bodyBg !== 'rgba(0, 0, 0, 0)' && bodyBg !== 'transparent') return bodyBg;
      const htmlBg = getComputedStyle(document.documentElement).backgroundColor;
      if (htmlBg && htmlBg !== 'rgba(0, 0, 0, 0)' && htmlBg !== 'transparent') return htmlBg;
      return '#111114';
    }

    async function capturePageScreenshot(region, filename) {
      const { domToCanvas } = await import('modern-screenshot');
      const bg = resolvePageBackground();
      const srcCanvas = await domToCanvas(document.body, {
        backgroundColor: bg,
        scale: 1,
        filter: (node) => !shouldExcludeFromCapture(node),
      });

      let vx = 0;
      let vy = 0;
      let vw = window.innerWidth;
      let vh = window.innerHeight;

      if (region) {
        vx = region.x;
        vy = region.y;
        vw = Math.max(1, region.width);
        vh = Math.max(1, region.height);
      } else if (!shellState.minimized && !shellState.folded) {
        if (shellState.dock === 'left') {
          vx = shellState.dockW;
          vw = Math.max(1, window.innerWidth - shellState.dockW);
        } else if (shellState.dock === 'right') {
          vx = 0;
          vw = Math.max(1, window.innerWidth - shellState.dockW);
        }
      }

      const bodyRect = document.body.getBoundingClientRect();
      const sx = vx - bodyRect.left;
      const sy = vy - bodyRect.top;

      const longest = Math.max(vw, vh);
      const scaleRatio = longest > MAX_SCREENSHOT_DIM ? MAX_SCREENSHOT_DIM / longest : 1;
      const outW = Math.max(1, Math.round(vw * scaleRatio));
      const outH = Math.max(1, Math.round(vh * scaleRatio));

      const outCanvas = document.createElement('canvas');
      outCanvas.width = outW;
      outCanvas.height = outH;
      const ctx = outCanvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D context unavailable');

      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, outW, outH);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(
        srcCanvas,
        -sx * scaleRatio,
        -sy * scaleRatio,
        srcCanvas.width * scaleRatio,
        srcCanvas.height * scaleRatio,
      );

      const quality = region ? 0.85 : 0.82;
      const dataUrl = outCanvas.toDataURL('image/jpeg', quality);
      const commaIdx = dataUrl.indexOf(',');
      const base64 = commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : dataUrl;
      const byteSize = Math.round(base64.length * 0.75);

      return {
        id: 'shot_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
        name: filename || 'page-screenshot.jpg',
        mimeType: 'image/jpeg',
        size: byteSize,
        kind: 'image',
        data: base64,
        width: outW,
        height: outH,
      };
    }

    async function handlePageScreenshotRequest() {
      try {
        const attachment = await capturePageScreenshot(null, 'page-screenshot.jpg');
        if (iframeEl && iframeEl.contentWindow) {
          iframeEl.contentWindow.postMessage(
            { type: 'vibeness-web:screenshot-captured', attachment },
            HOST_ORIGIN,
          );
        }
      } catch (err) {
        if (iframeEl && iframeEl.contentWindow) {
          iframeEl.contentWindow.postMessage(
            { type: 'vibeness-web:screenshot-error', error: err instanceof Error ? err.message : String(err) },
            HOST_ORIGIN,
          );
        }
      }
    }

    function restoreShellAfterAreaCapture() {
      if (autoCollapsedForArea) {
        autoCollapsedForArea = false;
        setFolded(false);
      }
    }

    function startAreaScreenshotCapture() {
      if (activeAreaCleanup) {
        activeAreaCleanup();
        activeAreaCleanup = null;
      }
      if (active) {
        stopPicker();
      }
      if (!shellState.minimized && !shellState.folded) {
        autoCollapsedForArea = true;
        setFolded(true);
      } else {
        autoCollapsedForArea = false;
      }

      const backdrop = document.createElement('div');
      backdrop.setAttribute('data-vite-claude-picker', 'area-backdrop');
      Object.assign(backdrop.style, {
        position: 'fixed',
        inset: '0',
        zIndex: '2147483646',
        cursor: 'crosshair',
        background: 'rgba(9, 9, 13, 0.28)',
        userSelect: 'none',
        touchAction: 'none',
      });

      const hud = document.createElement('div');
      hud.setAttribute('data-vite-claude-picker', 'area-hud');
      Object.assign(hud.style, {
        position: 'fixed',
        top: '14px',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: '2147483647',
        display: 'inline-flex',
        alignItems: 'center',
        gap: '10px',
        padding: '7px 12px',
        borderRadius: '999px',
        background: '#18181d',
        color: '#f4f4f5',
        border: '1px solid #5fa38e',
        fontSize: '12px',
        fontFamily: '-apple-system, BlinkMacSystemFont, Inter, Segoe UI, sans-serif',
        boxShadow: '0 10px 30px rgba(0, 0, 0, 0.45)',
        pointerEvents: 'auto',
      });

      const hudText = document.createElement('span');
      hudText.textContent = 'Drag to capture area · Esc to cancel';
      hud.appendChild(hudText);

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.setAttribute('data-vite-claude-picker', 'area-cancel');
      cancelBtn.textContent = 'Esc';
      Object.assign(cancelBtn.style, {
        border: '1px solid #3d3d4a',
        borderRadius: '999px',
        padding: '2px 8px',
        background: 'transparent',
        color: '#a1a1b0',
        fontSize: '11px',
        cursor: 'pointer',
      });
      hud.appendChild(cancelBtn);

      const box = document.createElement('div');
      box.setAttribute('data-vite-claude-picker', 'area-box');
      Object.assign(box.style, {
        position: 'fixed',
        zIndex: '2147483646',
        pointerEvents: 'none',
        display: 'none',
        border: '2px solid #5fa38e',
        borderRadius: '3px',
        boxShadow: '0 0 0 9999px rgba(9, 9, 13, 0.42)',
        boxSizing: 'border-box',
      });

      const dimBadge = document.createElement('span');
      dimBadge.setAttribute('data-vite-claude-picker', 'area-dims');
      Object.assign(dimBadge.style, {
        position: 'absolute',
        bottom: '-24px',
        right: '0',
        padding: '2px 6px',
        borderRadius: '4px',
        background: '#18181b',
        color: '#e4e4e7',
        border: '1px solid rgba(95, 163, 142, 0.7)',
        fontSize: '11px',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        whiteSpace: 'nowrap',
      });
      box.appendChild(dimBadge);

      document.documentElement.appendChild(backdrop);
      document.documentElement.appendChild(box);
      document.documentElement.appendChild(hud);

      let dragging = false;
      let startX = 0;
      let startY = 0;
      let curRect = null;

      const cleanup = () => {
        window.removeEventListener('pointermove', onMove, true);
        window.removeEventListener('pointerup', onUp, true);
        window.removeEventListener('keydown', onKeyDown, true);
        try { backdrop.remove(); } catch {}
        try { box.remove(); } catch {}
        try { hud.remove(); } catch {}
        if (activeAreaCleanup === cleanup) activeAreaCleanup = null;
      };
      activeAreaCleanup = cleanup;

      const cancel = () => {
        cleanup();
        restoreShellAfterAreaCapture();
      };

      const onKeyDown = (ev) => {
        if (ev.key === 'Escape') {
          ev.preventDefault();
          ev.stopPropagation();
          cancel();
        }
      };

      cancelBtn.addEventListener('pointerdown', (ev) => ev.stopPropagation());
      cancelBtn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        cancel();
      });

      const updateBox = (x1, y1, x2, y2) => {
        const left = Math.min(x1, x2);
        const top = Math.min(y1, y2);
        const width = Math.abs(x2 - x1);
        const height = Math.abs(y2 - y1);
        curRect = { x: left, y: top, width, height };
        box.style.display = 'block';
        box.style.left = left + 'px';
        box.style.top = top + 'px';
        box.style.width = width + 'px';
        box.style.height = height + 'px';
        dimBadge.textContent = Math.round(width) + ' × ' + Math.round(height);
      };

      const onMove = (ev) => {
        if (!dragging) return;
        ev.preventDefault();
        updateBox(startX, startY, ev.clientX, ev.clientY);
      };

      const onUp = async (ev) => {
        if (!dragging) return;
        dragging = false;
        ev.preventDefault();
        updateBox(startX, startY, ev.clientX, ev.clientY);
        const capturedRect = curRect;
        cleanup();
        if (!capturedRect || capturedRect.width < 10 || capturedRect.height < 10) {
          restoreShellAfterAreaCapture();
          return;
        }
        try {
          const attachment = await capturePageScreenshot(capturedRect, 'area-screenshot.jpg');
          restoreShellAfterAreaCapture();
          if (iframeEl && iframeEl.contentWindow) {
            iframeEl.contentWindow.postMessage(
              { type: 'vibeness-web:screenshot-captured', attachment },
              HOST_ORIGIN,
            );
          }
        } catch (err) {
          restoreShellAfterAreaCapture();
          if (iframeEl && iframeEl.contentWindow) {
            iframeEl.contentWindow.postMessage(
              { type: 'vibeness-web:screenshot-error', error: err instanceof Error ? err.message : String(err) },
              HOST_ORIGIN,
            );
          }
        }
      };

      backdrop.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0) return;
        ev.preventDefault();
        ev.stopPropagation();
        dragging = true;
        startX = ev.clientX;
        startY = ev.clientY;
        backdrop.style.background = 'transparent';
        updateBox(startX, startY, startX, startY);
      });

      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onUp, true);
      window.addEventListener('keydown', onKeyDown, true);
    }

    const reportTabMeta = (focused) => {
      try {
        fetch(API_BASE + '/bridge-meta', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-vibeness-web-token': SESSION_TOKEN,
          },
          body: JSON.stringify({
            tabId: hostTabId,
            url: window.location.href,
            title: document.title || '',
            width: window.innerWidth,
            height: window.innerHeight,
            focused: Boolean(focused),
          }),
          keepalive: true,
        }).catch(() => {});
      } catch {}
    };

    window.addEventListener('focus', () => reportTabMeta(true));
    window.addEventListener('pointerdown', () => reportTabMeta(true), true);
    window.addEventListener('resize', () => reportTabMeta(false));
    window.addEventListener('popstate', () => reportTabMeta(false));
    window.addEventListener('hashchange', () => reportTabMeta(false));
    window.addEventListener('message', (e) => {
      if (e.data && e.data.type === 'vibeness-web:claim-active') reportTabMeta(true);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') reportTabMeta(true);
    });

    const bridgeQuery = new URLSearchParams({
      tabId: hostTabId,
      token: SESSION_TOKEN,
      url: window.location.href,
      title: document.title || '',
      vw: String(window.innerWidth),
      vh: String(window.innerHeight),
    });
    const bridgeEs = new EventSource(API_BASE + '/bridge?' + bridgeQuery.toString());
    bridgeEs.onmessage = async (event) => {
      try {
        const payload = JSON.parse(event.data);
        if (payload && payload.type === 'panel-updated') {
          // A new build of the panel: the chat itself lives on the server, so only the page reloads.
          if (iframeEl && iframeEl.contentWindow) iframeEl.contentWindow.location.reload();
          return;
        }
        if (!payload || !payload.cmdId) return;
        try {
          const result = await executeBridgeTool(payload.tool, payload.args || {});
          await fetch(API_BASE + '/bridge-result', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-vibeness-web-token': SESSION_TOKEN,
            },
            body: JSON.stringify({ cmdId: payload.cmdId, result }),
          });
        } catch (err) {
          await fetch(API_BASE + '/bridge-result', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-vibeness-web-token': SESSION_TOKEN,
            },
            body: JSON.stringify({
              cmdId: payload.cmdId,
              error: err instanceof Error ? err.message : String(err),
            }),
          });
        }
      } catch {}
    };
  } catch (err) {
    console.warn('[vibeness-web-devtools] host shell/picker init skipped:', err);
  }
})();
`;
}
