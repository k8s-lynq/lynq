'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export interface TourStep {
  /** `data-tour` value of the element to highlight; none centres the card. */
  target?: string;
  title: string;
  body: string;
  /** A picture above the title; the card is wider for it. Decorative: the text must say the same. */
  media?: ReactNode;
}

export interface TourLabels {
  next: string;
  back: string;
  done: string;
  skip: string;
  of: string;
}

type Box = { top: number; left: number; width: number; height: number };
const PAD = 8;
const CARD_W = 340;

/**
 * Coach marks: dims the page, spotlights one region at a time and explains it. Keyboard: ← → to
 * move, Esc to close. Closing never loses anything; the page's Tour button replays it.
 * `lead` is a card shown, centred, before the first step (the language choice); it calls `go` to
 * start the steps.
 */
export function Tour({
  steps,
  open,
  onClose,
  labels,
  lead,
}: {
  steps: TourStep[];
  open: boolean;
  onClose: () => void;
  labels: TourLabels;
  lead?: (go: () => void) => ReactNode;
}) {
  const [i, setI] = useState(0);
  const [leadDone, setLeadDone] = useState(false);
  const leading = !!lead && !leadDone;
  const [box, setBox] = useState<Box | null>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const step = steps[Math.min(i, steps.length - 1)];

  // Measure the target after layout (and on resize/scroll), outside React's render.
  useEffect(() => {
    if (!open || leading) return;
    let raf = 0;
    const measure = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const el = step.target ? document.querySelector<HTMLElement>(`[data-tour="${step.target}"]`) : null;
        if (!el) return setBox(null);
        const r = el.getBoundingClientRect();
        setBox({ top: r.top - PAD, left: r.left - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 });
      });
    };
    const el = step.target ? document.querySelector<HTMLElement>(`[data-tour="${step.target}"]`) : null;
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    measure();
    const t = setTimeout(measure, 350);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    nextRef.current?.focus();
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(t);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [open, leading, step.target]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setI(0);
        onClose();
      } else if (leading) return;
      else if (e.key === 'ArrowRight') setI((v) => Math.min(v + 1, steps.length - 1));
      else if (e.key === 'ArrowLeft') setI((v) => Math.max(v - 1, 0));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, leading, onClose, steps.length]);

  if (!open || typeof document === 'undefined') return null;

  // Card: beside the target when there is room, else below or above it, else centred.
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  // Centred with `translate`, not `transform`: the entrance animation (hero-fade) owns transform.
  let style: React.CSSProperties = { top: '50%', left: '50%', translate: '-50% -50%' };
  if (box && !leading) {
    const w = Math.min(CARD_W, vw - 24);
    if (box.left + box.width + 16 + w < vw) style = { top: Math.max(12, Math.min(box.top, vh - 260)), left: box.left + box.width + 16 };
    else if (box.left - 16 - w > 0) style = { top: Math.max(12, Math.min(box.top, vh - 260)), left: box.left - 16 - w };
    else if (box.top + box.height + 220 < vh) style = { top: box.top + box.height + 12, left: Math.max(12, Math.min(box.left, vw - w - 12)) };
    else style = { top: Math.max(12, box.top - 232), left: Math.max(12, Math.min(box.left, vw - w - 12)) };
  }
  const last = i === steps.length - 1;
  const close = () => {
    setI(0);
    onClose();
  };

  return createPortal(
    <div className="fixed inset-0 z-[100]" role="dialog" aria-modal="true" aria-labelledby="tour-title">
      {box && !leading ? <div className="tour-spot" style={box} /> : <div className="fixed inset-0 bg-black/55" />}
      <div className="absolute inset-0" onClick={close} />
      <div
        className={`hero-fade absolute ${step.media && !leading ? 'w-[min(560px,calc(100vw-24px))]' : 'w-[min(340px,calc(100vw-24px))]'} max-h-[calc(100vh-24px)] overflow-y-auto rounded-xl border border-lynq-border bg-lynq-surface p-4 shadow-2xl`}
        style={style}
        key={leading ? 'lead' : i}
      >
        {leading ? (
          lead!(() => setLeadDone(true))
        ) : (
          <>
        {step.media ? <div className="mb-3 overflow-hidden rounded-lg border border-lynq-border">{step.media}</div> : null}
        <p className="font-mono text-[11px] text-lynq-muted">
          {i + 1} {labels.of} {steps.length}
        </p>
        <h2 id="tour-title" className="mt-1 text-base font-semibold">
          {step.title}
        </h2>
        <p className="mt-1.5 text-sm text-lynq-muted">{step.body}</p>
        <div className="mt-4 flex items-center justify-between gap-2">
          <button type="button" onClick={close} className="text-xs text-lynq-muted hover:text-lynq-fg">
            {labels.skip}
          </button>
          <span className="flex gap-2">
            {i > 0 && (
              <button type="button" onClick={() => setI(i - 1)} className="rounded-full border border-lynq-border px-3 py-1 text-sm hover:border-lynq-primary">
                {labels.back}
              </button>
            )}
            <button
              ref={nextRef}
              type="button"
              onClick={() => (last ? close() : setI(i + 1))}
              className="rounded-full bg-lynq-primary px-3.5 py-1 text-sm font-medium text-[var(--lynq-primary-foreground)]"
            >
              {last ? labels.done : labels.next}
            </button>
          </span>
        </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
