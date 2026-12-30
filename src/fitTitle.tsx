// A title that is never cut (fit.ts). Drawn at its own size with every line, measured before
// the screen is painted (a layout effect: no flash), and made smaller when it needs more lines than its place has —
// never under 16 px nor three quarters of its size; past that it keeps the lines it needs. No « … », no clamp, nothing moves.
// Measured again when its box changes width or the text size changes (one ResizeObserver per window, shared by
// every title of it), not only when it is first drawn; its own new height is not a reason (fit.ts, refit).
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { fs } from './look';
import { CX_WORDS } from './ui/console';
import { fitSize, minFor, refit, type FitMeasure } from './fit';

type Props = { text: ReactNode; base: number; lines?: number; lineHeight?: number; min?: number; style?: CSSProperties; className?: string };

// One observer per window (the page, the picture in picture): each title it watches has its own handler.
const watchers = new WeakMap<object, { ro: any; handlers: Map<Element, () => void> }>();
function watch(el: HTMLElement, handler: () => void): () => void {
  const view: any = el.ownerDocument?.defaultView;
  if (!view || typeof view.ResizeObserver !== 'function') return () => {};
  let w = watchers.get(view);
  if (!w) {
    const handlers = new Map<Element, () => void>();
    const ro = new view.ResizeObserver((entries: { target: Element }[]) => {
      for (const e of entries) { try { handlers.get(e.target)?.(); } catch { /* one title, not the others */ } }
    });
    w = { ro, handlers };
    watchers.set(view, w);
  }
  const mine = w;
  mine.handlers.set(el, handler);
  mine.ro.observe(el);
  return () => { mine.handlers.delete(el); try { mine.ro.unobserve(el); } catch { /* window gone */ } };
}

function drawn(el: HTMLElement): number {
  return parseFloat(el.ownerDocument?.defaultView?.getComputedStyle(el).fontSize || '') || 0;   // text scale included
}

function Fitted({ text, base, lines = 2, lineHeight = 1.25, min, style, className }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [px, setPx] = useState(base);
  const [round, setRound] = useState(0);            // a new round: drawn at `base` again, then measured
  const shown = useRef(base);                        // the size asked at this render (the observer reads it)
  shown.current = px;
  const fitted = useRef<FitMeasure | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    try {
      const size = drawn(el);
      if (!size) return;
      fitted.current = { width: el.clientWidth, scale: size / base };
      const r = fitSize(base, el.scrollHeight, lines * lineHeight * size, min ?? minFor(base));
      if (r.px !== base) setPx(r.px);
    } catch { /* kept at its size, every line shown */ }
  }, [round]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    return watch(el, () => {
      const size = drawn(el);
      if (!refit(fitted.current, { width: el.clientWidth, scale: size / (shown.current || base) })) return;
      fitted.current = null;                         // until the next measure
      setPx(base); setRound((n) => n + 1);
    });
  }, []);
  return <div ref={ref} className={className} data-md-fit={px !== base ? String(px) : undefined}
    style={{ ...style, fontSize: fs(px), lineHeight, ...CX_WORDS }}>{text}</div>;
}

/** A title of `base` px (at 100 %) for `lines` lines, never cut; measured again when its text, its size, its box's width or
 * the text size changes. */
export function FitTitle(p: Props) {
  return <Fitted key={`${typeof p.text === 'string' ? p.text : ''}|${p.base}|${p.lines ?? 2}`} {...p} />;
}
