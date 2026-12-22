import { useEffect, useState } from 'react';
import { defineTool } from 'virtual:vibeness-web-sdk';

type ViewportPreset = 'desktop' | 'tablet' | 'mobile';

const PRESETS: Record<ViewportPreset, { label: string; width: number | null }> = {
  desktop: { label: 'Desktop', width: null },
  tablet: { label: 'Tablet · 768', width: 768 },
  mobile: { label: 'Mobile · 390', width: 390 },
};

interface HostViewportState {
  virtualWidth: number | null;
  originalMedia: WeakMap<CSSMediaRule, string>;
  touchedRules: Set<CSSMediaRule>;
  originalRootStyle: string | null;
  originalMatchMedia: typeof window.matchMedia | null;
}

function getHostState(win: Window): HostViewportState {
  const w = win as unknown as { __VIBENESS_WEB_VIEWPORT__?: HostViewportState };
  if (!w.__VIBENESS_WEB_VIEWPORT__) {
    w.__VIBENESS_WEB_VIEWPORT__ = {
      virtualWidth: null,
      originalMedia: new WeakMap(),
      touchedRules: new Set(),
      originalRootStyle: null,
      originalMatchMedia: null,
    };
  }
  return w.__VIBENESS_WEB_VIEWPORT__;
}

function toPx(val: string, unit: string): number {
  const n = parseFloat(val);
  if (unit === 'rem' || unit === 'em') return n * 16;
  return n;
}

/**
 * Evaluates width conditions in a media query string against a virtual width.
 * Returns null if the query has no width constraints (so prefers-color-scheme, print, etc. are untouched).
 */
function evaluateWidthMedia(mediaText: string, width: number): boolean | null {
  const lower = mediaText.toLowerCase();
  if (lower.includes('print') && !lower.includes('screen')) return null;

  let matchedAnyWidth = false;
  let allPass = true;

  const check = (cond: boolean) => {
    matchedAnyWidth = true;
    if (!cond) allPass = false;
  };

  // Classic (min-width: 768px) / (max-width: 640px)
  const classicRe = /\(\s*(min|max)-width\s*:\s*([\d.]+)\s*(px|em|rem)\s*\)/gi;
  let m: RegExpExecArray | null;
  while ((m = classicRe.exec(lower)) !== null) {
    const px = toPx(m[2], m[3]);
    check(m[1] === 'min' ? width >= px : width <= px);
  }

  // Range syntax: (width >= 768px), (width < 640px), etc.
  const rangeRe = /\(\s*width\s*(<=|>=|<|>)\s*([\d.]+)\s*(px|em|rem)\s*\)/gi;
  while ((m = rangeRe.exec(lower)) !== null) {
    const px = toPx(m[2], m[3]);
    const op = m[1];
    check(op === '>=' ? width >= px : op === '<=' ? width <= px : op === '>' ? width > px : width < px);
  }

  // Reversed range syntax: (768px <= width)
  const revRangeRe = /\(\s*([\d.]+)\s*(px|em|rem)\s*(<=|>=|<|>)\s*width\s*\)/gi;
  while ((m = revRangeRe.exec(lower)) !== null) {
    const px = toPx(m[1], m[2]);
    const op = m[3];
    check(op === '<=' ? px <= width : op === '>=' ? px >= width : op === '<' ? px < width : px > width);
  }

  return matchedAnyWidth ? allPass : null;
}

function walkCssRules(rules: CSSRuleList, visit: (rule: CSSMediaRule) => void) {
  for (let i = 0; i < rules.length; i++) {
    const rule = rules[i];
    if (typeof CSSMediaRule !== 'undefined' && rule instanceof CSSMediaRule) {
      visit(rule);
    }
    if ('cssRules' in rule) {
      try {
        walkCssRules((rule as CSSGroupingRule).cssRules, visit);
      } catch {
        // ignore unreadable nested rules
      }
    }
  }
}

function applyVirtualViewport(win: Window, width: number | null) {
  const doc = win.document;
  const state = getHostState(win);
  const root = (doc.getElementById('root') || doc.body.firstElementChild) as HTMLElement | null;

  // 1. Restore or frame #root (transform: translateZ(0) traps position:fixed inside the device frame)
  if (root) {
    if (width === null) {
      if (state.originalRootStyle !== null) {
        root.setAttribute('style', state.originalRootStyle);
        state.originalRootStyle = null;
      }
    } else {
      if (state.originalRootStyle === null) {
        state.originalRootStyle = root.getAttribute('style') || '';
      }
      Object.assign(root.style, {
        width: `${width}px`,
        maxWidth: `${width}px`,
        minHeight: 'calc(100vh - 36px)',
        margin: '18px auto',
        border: '1px solid rgba(167, 139, 250, 0.35)',
        borderRadius: '16px',
        boxShadow: '0 20px 60px rgba(0, 0, 0, 0.45)',
        overflowX: 'hidden',
        transform: 'translateZ(0)',
        transition: 'width 200ms cubic-bezier(0.22, 1, 0.36, 1)',
      });
    }
  }

  // 2. Rewrite or restore @media rules across all same-origin stylesheets
  for (let i = 0; i < doc.styleSheets.length; i++) {
    const sheet = doc.styleSheets[i];
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // cross-origin stylesheet
    }
    walkCssRules(rules, (rule) => {
      if (width === null) {
        const orig = state.originalMedia.get(rule);
        if (orig !== undefined) {
          rule.media.mediaText = orig;
          state.touchedRules.delete(rule);
        }
        return;
      }

      const orig = state.originalMedia.get(rule) ?? rule.media.mediaText;
      if (!state.originalMedia.has(rule)) {
        state.originalMedia.set(rule, orig);
      }
      const result = evaluateWidthMedia(orig, width);
      if (result === null) return;
      state.touchedRules.add(rule);
      rule.media.mediaText = result ? 'all' : 'not all';
    });
  }

  // 3. Patch window.matchMedia for JS hooks (useMediaQuery, etc.)
  if (width === null) {
    if (state.originalMatchMedia) {
      win.matchMedia = state.originalMatchMedia;
      state.originalMatchMedia = null;
    }
  } else {
    if (!state.originalMatchMedia) {
      state.originalMatchMedia = win.matchMedia.bind(win);
    }
    const nativeMatchMedia = state.originalMatchMedia;
    win.matchMedia = ((query: string) => {
      const mql = nativeMatchMedia(query);
      const vWidth = state.virtualWidth;
      if (vWidth === null) return mql;
      const evaluated = evaluateWidthMedia(query, vWidth);
      if (evaluated === null) return mql;
      return new Proxy(mql, {
        get(target, prop) {
          if (prop === 'matches') return evaluated;
          const val = Reflect.get(target, prop, target);
          return typeof val === 'function' ? val.bind(target) : val;
        },
      });
    }) as typeof window.matchMedia;
  }

  state.virtualWidth = width;
  try {
    win.dispatchEvent(new Event('resize'));
  } catch {
    // ignore
  }
}

export default defineTool({
  id: 'viewport-mode',
  title: 'Responsive Viewport',
  description: 'Switch Mobile / Tablet / Desktop live without reloading or losing React state.',
  category: 'UI',
  expandable: true,
  render(ctx) {
    const [preset, setPreset] = useState<ViewportPreset>(() =>
      ctx.storage.get<ViewportPreset>('preset', 'desktop'),
    );
    const [customWidth, setCustomWidth] = useState<string>('430');

    useEffect(() => {
      const win = ctx.page.window;
      if (!win) return;
      const current = getHostState(win).virtualWidth;
      if (current === 390) setPreset('mobile');
      else if (current === 768) setPreset('tablet');
      else if (current === null) setPreset('desktop');
    }, [ctx]);

    const selectPreset = (next: ViewportPreset) => {
      const win = ctx.page.window;
      if (!win) return;
      setPreset(next);
      ctx.storage.set('preset', next);
      const width = PRESETS[next].width;
      applyVirtualViewport(win, width);
      ctx.log('set_viewport', { preset: next, width: width ?? 'native' });
    };

    const applyCustom = () => {
      const win = ctx.page.window;
      const px = Math.max(320, Math.min(1440, parseInt(customWidth, 10) || 390));
      if (!win) return;
      applyVirtualViewport(win, px);
      ctx.log('set_viewport', { preset: 'custom', width: px });
    };

    return (
      <ctx.ui.Stack gap={8}>
        <ctx.ui.Row gap={6}>
          {(['mobile', 'tablet', 'desktop'] as const).map((key) => (
            <ctx.ui.Button
              key={key}
              variant={preset === key ? 'primary' : 'default'}
              onClick={() => selectPreset(key)}
            >
              {PRESETS[key].label}
            </ctx.ui.Button>
          ))}
        </ctx.ui.Row>

        {ctx.expanded && (
          <ctx.ui.Row gap={6}>
            <div style={{ flex: 1 }}>
              <ctx.ui.Input
                type="number"
                value={customWidth}
                onChange={setCustomWidth}
                placeholder="Width in px (320-1440)"
                label="Custom width (px)"
              />
            </div>
            <ctx.ui.Button variant="primary" onClick={applyCustom}>
              Apply
            </ctx.ui.Button>
          </ctx.ui.Row>
        )}
      </ctx.ui.Stack>
    );
  },
});
