'use client';

import { useWorkbenchText } from './workbench-i18n';
import { Focus, Hand, Maximize2, Minus, Plus } from 'lucide-react';
import { flushSync } from 'react-dom';
import { useEffectEvent, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { routeTopologyEdges, topologyEdgeId, type MeasuredEdge, type TopologyEdge } from './topology-routing';
import { routeAroundObstacles } from './topology-obstacle-routing';
import { sceneBounds, useTopologySceneMotion } from './topology-scene-motion';

export type { TopologyEdge } from './topology-routing';
const color = { render: 'var(--lynq-kind-form)', input: 'var(--lynq-kind-hub)', owner: 'var(--lynq-kind-hub)', route: 'var(--lynq-primary)' };
type Point = { x: number; y: number };
type Camera = Point & { scale: number };
const startCamera: Camera = { x: 12, y: 12, scale: 1 };
const control = 'flex min-h-8 min-w-8 items-center justify-center gap-1 rounded border border-lynq-border bg-lynq-surface px-1.5 text-xs hover:border-lynq-primary focus-visible:outline-2 focus-visible:outline-lynq-primary';

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const transform = ({ x, y, scale }: Camera) => `translate(${x}px, ${y}px) scale(${scale})`;

export function TopologyCanvas({ edges, focus, selectedAnchor, summary, children, viewportHeight, compact, scene }: {
  edges: TopologyEdge[]; focus: ReadonlySet<string>; selectedAnchor?: string; summary?: string; children: ReactNode; viewportHeight?: string; compact?: boolean;
  scene?: { id?: string; anchor?: string; frameTogether?: readonly string[]; contextEdgeOpacity?: number };
}) {
  const ui = useWorkbenchText();
  const viewport = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const edgeModel = useRef(edges);
  const memo = useRef('');
  const [camera, setCamera] = useState(startCamera);
  const cameraRef = useRef(startCamera);
  const cameraAnimation = useRef<Animation | undefined>(undefined);
  useTopologySceneMotion(scene?.id, canvas, viewport);
  const locateFocus = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const target = locateFocus.current;
    if (target?.isConnected) target.focus({ preventScroll: true });
    locateFocus.current = null;
  }, [camera]);
  const [world, setWorld] = useState({ width: 0, height: 0 });
  const autoFit = useRef(true);
  const autoFrame = useRef(scene?.anchor);
  const frameTogether = useRef(scene?.frameTogether);
  const frameWholeScene = useRef(false);
  const framedStage = useRef<string | undefined>(undefined);
  const [panMode, setPanMode] = useState(false);
  const [dragging, setDragging] = useState(false);
  const pointers = useRef(new Map<number, Point>());
  const drag = useRef<{ initial: Point; camera: Camera; pinchDistance?: number; moved: boolean } | undefined>(undefined);
  const suppressClick = useRef(0);
  const [measured, setMeasured] = useState<MeasuredEdge[]>([]);
  const markerId = useId().replaceAll(':', '');
  const instructions = useId();
  const lastAnchors = useRef(new Map<string, { element: HTMLElement; bounds: DOMRect; copy: HTMLElement }>());

  // Not measured yet (the static page): the canvas takes its own height, the one measured later.
  const natural = !viewportHeight && !world.height;
  const height = viewportHeight ?? Math.min(680, Math.max(340, world.height + 24));

  function displayedCamera() {
    const root = canvas.current;
    if (!scene || !root || !cameraAnimation.current) return cameraRef.current;
    const matrix = new DOMMatrixReadOnly(getComputedStyle(root).transform);
    return { x: matrix.e, y: matrix.f, scale: matrix.a };
  }

  function move(next: Camera, animate = false) {
    const root = canvas.current;
    if (scene && root) {
      const current = displayedCamera();
      cameraAnimation.current?.cancel();
      cameraAnimation.current = undefined;
      root.style.transform = transform(next);
      if (animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const motion = root.animate([{ transform: transform(current) }, { transform: transform(next) }], {
          duration: 330, easing: 'cubic-bezier(.22, .65, .32, 1)',
        });
        cameraAnimation.current = motion;
        motion.onfinish = () => { if (cameraAnimation.current === motion) cameraAnimation.current = undefined; };
      }
    }
    cameraRef.current = next;
    setCamera(next);
  }

  function fit(animate = false) {
    const root = canvas.current;
    const screen = viewport.current;
    if (!root || !screen || !root.offsetWidth || !root.offsetHeight) return;
    const width = root.offsetWidth;
    const height = root.offsetHeight;
    const following = scene && !frameWholeScene.current;
    let scale = Math.min(1, (screen.clientWidth - 24) / width, following ? 1 : (screen.clientHeight - 24) / height);
    let y = 12;
    const anchor = autoFrame.current;
    if (following && anchor) {
      const target = root.querySelector<HTMLElement>(`[data-topology-anchor="${CSS.escape(anchor)}"]`);
      if (target) {
        const bounds = sceneBounds(target, root);
        let top = bounds.top;
        let bottom = bounds.bottom;
        for (const key of frameTogether.current ?? []) {
          const item = root.querySelector<HTMLElement>(`[data-topology-anchor="${CSS.escape(key)}"]`);
          if (!item) continue;
          const rect = sceneBounds(item, root);
          top = Math.min(top, rect.top);
          bottom = Math.max(bottom, rect.bottom);
        }
        if (frameTogether.current?.length) scale = Math.min(scale, (screen.clientHeight - 24) / (bottom - top));
        y = Math.min(12, Math.max(screen.clientHeight - 12 - bottom * scale, Math.min(cameraRef.current.y, 12 - top * scale)));
      }
    }
    autoFit.current = true;
    const current = cameraRef.current;
    const x = (screen.clientWidth - width * scale) / 2;
    if (Math.abs(current.x - x) > .1 || Math.abs(current.y - y) > .1 || Math.abs(current.scale - scale) > .001) {
      move({ x, y, scale }, animate);
    }
  }

  function fitAll() {
    frameWholeScene.current = true;
    fit();
  }

  function locateSelection() {
    const root = canvas.current;
    const screen = viewport.current;
    if (!root || !screen || !selectedAnchor) return;
    const selected = root.querySelector<HTMLElement>(`[data-topology-anchor="${CSS.escape(selectedAnchor)}"]`);
    if (!selected) return;
    for (let layer = selected.closest('details'); layer && root.contains(layer); layer = layer.parentElement?.closest('details') ?? null) {
      layer.open = true;
    }

    const current = displayedCamera();
    const bounds = selected.getBoundingClientRect();
    const worldBounds = root.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const width = bounds.width / current.scale;
    const height = bounds.height / current.scale;
    const centerX = (bounds.left - worldBounds.left) / current.scale + width / 2;
    const centerY = (bounds.top - worldBounds.top) / current.scale + height / 2;
    const scale = Math.min(Math.max(1.15, Math.min(current.scale, 1.6)),
      (screen.clientWidth - 24) / width, (screen.clientHeight - 24) / height);
    if (scale <= 0) return;

    autoFit.current = false;
    locateFocus.current = selected.matches('button') ? selected : selected.querySelector<HTMLElement>('button') ?? screen;
    move({ x: screen.clientWidth / 2 - centerX * scale, y: screen.clientHeight / 2 - centerY * scale, scale });
  }

  function zoom(factor: number, nextPoint: Point, basis = displayedCamera(), initialPoint = nextPoint) {
    const minimum = Math.min(.2, basis.scale);
    const scale = Math.min(2.5, Math.max(minimum, basis.scale * factor));
    const ratio = scale / basis.scale;
    autoFit.current = false;
    move({
      scale,
      x: nextPoint.x - (initialPoint.x - basis.x) * ratio,
      y: nextPoint.y - (initialPoint.y - basis.y) * ratio,
    });
  }

  function zoomAtCenter(factor: number) {
    const screen = viewport.current;
    if (screen) zoom(factor, { x: screen.clientWidth / 2, y: screen.clientHeight / 2 });
  }

  function localPoint(event: Pick<PointerEvent, 'clientX' | 'clientY'>) {
    const box = viewport.current!.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  function beginPointer(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || (event.pointerType === 'touch' && !panMode)) return;
    const target = event.target as HTMLElement;
    if (target.closest('[data-topology-static]') || (event.pointerType !== 'touch' && target.closest('button, summary, a, input, select, textarea, [contenteditable]'))) return;
    const basis = displayedCamera();
    const point = localPoint(event);
    pointers.current.set(event.pointerId, point);
    const [one, two] = pointers.current.values();
    drag.current = two ? { initial: mid(one, two), camera: basis, pinchDistance: distance(one, two) || 1, moved: true } :
      { initial: point, camera: basis, moved: false };
  }

  function movePointer(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (!active || !pointers.current.has(event.pointerId)) return;
    const point = localPoint(event);
    pointers.current.set(event.pointerId, point);
    if (!active.moved && distance(active.initial, point) < 5) return;
    active.moved = true;
    autoFit.current = false;
    for (const id of pointers.current.keys()) {
      if (!event.currentTarget.hasPointerCapture(id)) event.currentTarget.setPointerCapture(id);
    }
    setDragging(true);
    const [one, two] = pointers.current.values();
    if (two && active.pinchDistance) zoom(distance(one, two) / active.pinchDistance, mid(one, two), active.camera, active.initial);
    else move({ ...active.camera, x: active.camera.x + point.x - active.initial.x, y: active.camera.y + point.y - active.initial.y });
  }

  function endPointer(event: PointerEvent<HTMLDivElement>) {
    if (!pointers.current.delete(event.pointerId)) return;
    if (drag.current?.moved) suppressClick.current = performance.now() + 140;
    const [remaining] = pointers.current.values();
    drag.current = remaining ? { initial: remaining, camera: cameraRef.current, moved: true } : undefined;
    if (!remaining) setDragging(false);
  }

  function onKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey) return;
    const offset = event.shiftKey ? 160 : 48;
    const directions: Record<string, Point> = {
      ArrowLeft: { x: offset, y: 0 }, ArrowRight: { x: -offset, y: 0 },
      ArrowUp: { x: 0, y: offset }, ArrowDown: { x: 0, y: -offset },
    };
    const delta = directions[event.key];
    if (delta) {
      event.preventDefault();
      autoFit.current = false;
      const current = displayedCamera();
      move({ ...current, x: current.x + delta.x, y: current.y + delta.y });
    } else if (event.key === '+' || event.key === '=' || event.key === '-') {
      event.preventDefault();
      zoomAtCenter(event.key === '-' ? 1 / 1.2 : 1.2);
    } else if (event.key === '0' || event.key === 'Home') {
      event.preventDefault();
      fitAll();
    }
  }

  function update(root: HTMLDivElement) {
    const rootBox = root.getBoundingClientRect();
    const scale = root.offsetWidth ? rootBox.width / root.offsetWidth : 1;
    if (scale <= 0) return;
    if (scene) {
      const boxes = new Map<string, DOMRect>();
      // Camera-only changes must not reorder routes due to subpixel transform noise.
      const snap = (value: number) => Math.round(value * 100) / 100;
      const parents = new Map<string, string>();
      for (const element of root.querySelectorAll<HTMLElement>('[data-topology-anchor], [data-topology-obstacle], [data-scene-exit]')) {
        const rect = element.getBoundingClientRect();
        if (!rect.width || !rect.height) continue;
        const id = element.dataset.topologyAnchor ?? element.dataset.topologyObstacle ?? `exit:${element.dataset.sceneExit}`;
        const parent = element.parentElement?.closest<HTMLElement>('[data-topology-anchor]')?.dataset.topologyAnchor;
        if (parent) parents.set(id, parent);
        boxes.set(id, new DOMRect(snap((rect.left - rootBox.left) / scale), snap((rect.top - rootBox.top) / scale),
          snap(rect.width / scale), snap(rect.height / scale)));
      }
      const next = routeAroundObstacles(edgeModel.current, boxes, parents, {
        left: 0, right: root.offsetWidth, top: 0, bottom: root.offsetHeight,
      });
      const signature = JSON.stringify(next);
      if (signature !== memo.current) {
        memo.current = signature;
        setMeasured(next);
      }
      return;
    }
    const anchors = new Map<string, DOMRect>();
    const elements = new Map<string, { element: HTMLElement; bounds: DOMRect; copy: HTMLElement }>();
    for (const element of root.querySelectorAll<HTMLElement>('[data-topology-anchor]')) {
      if (element.closest('details:not([open])')) continue;
      const key = element.dataset.topologyAnchor!;
      const rect = element.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      const bounds = new DOMRect((rect.left - rootBox.left) / scale, (rect.top - rootBox.top) / scale, rect.width / scale, rect.height / scale);
      anchors.set(key, bounds);
      const previous = lastAnchors.current.get(key);
      const copy = previous?.element === element ? previous.copy : element.cloneNode(true) as HTMLElement;
      if (copy !== previous?.copy) {
        // Child tiles already get their own exit animation.
        copy.querySelector('[data-logical-children]')?.replaceChildren();
        copy.querySelectorAll('[id]').forEach((element) => element.removeAttribute('id'));
      }
      elements.set(key, { element, bounds, copy });
    }
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      for (const [key, previous] of lastAnchors.current) {
        if (elements.has(key) || previous.element.isConnected || key.startsWith('render:')) continue;
        const ghost = previous.copy;
        const { bounds } = previous;
        ghost.removeAttribute('data-topology-anchor');
        ghost.setAttribute('aria-hidden', 'true');
        ghost.inert = true;
        Object.assign(ghost.style, {
          position: 'absolute', zIndex: '6', margin: '0', translate: 'none', pointerEvents: 'none',
          left: `${bounds.left}px`, top: `${bounds.top}px`,
          width: `${bounds.width}px`, height: `${bounds.height}px`,
        });
        root.append(ghost);
        const fade = ghost.animate([{ opacity: .7, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(.92)' }], { duration: 220, easing: 'ease-in' });
        void fade.finished.then(() => ghost.remove(), () => ghost.remove());
      }
    }
    lastAnchors.current = elements;
    const next = routeTopologyEdges(edgeModel.current, anchors);
    const signature = JSON.stringify(next);
    if (signature !== memo.current) {
      memo.current = signature;
      setMeasured(next);
    }
  }

  const measureTopology = useEffectEvent(update);
  const fitCamera = useEffectEvent(fit);
  const zoomCamera = useEffectEvent(zoom);

  useLayoutEffect(() => {
    edgeModel.current = edges;
    if (canvas.current) measureTopology(canvas.current);
  }, [edges]);

  useLayoutEffect(() => {
    const root = canvas.current;
    const screen = viewport.current;
    if (!root || !screen) return;
    const detach = new AbortController();
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    motion.addEventListener('change', () => { if (motion.matches) cameraAnimation.current?.cancel(); }, { signal: detach.signal });
    const observer = new ResizeObserver(() => {
      const width = Math.max(310, screen.clientWidth - 24);
      if (root.offsetWidth !== width) root.style.width = `${width}px`;
      const height = root.offsetHeight;
      setWorld((previous) => previous.width === width && previous.height === height ? previous : { width, height });
      measureTopology(root);
      if (autoFit.current) fitCamera();
    });
    observer.observe(root);
    observer.observe(screen);
    root.addEventListener('toggle', () => measureTopology(root), { capture: true, signal: detach.signal });
    screen.addEventListener('wheel', (event) => {
      if (!event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      const bounds = screen.getBoundingClientRect();
      const amount = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? screen.clientHeight : 1);
      zoomCamera(Math.exp(-Math.max(-180, Math.min(180, amount)) * .003), { x: event.clientX - bounds.left, y: event.clientY - bounds.top });
    }, { passive: false, signal: detach.signal });
    return () => {
      observer.disconnect();
      detach.abort();
    };
  }, []);

  const stageId = scene?.id;
  const stageAnchor = scene?.anchor;
  const stageFrameTogether = scene?.frameTogether;
  useLayoutEffect(() => {
    const root = canvas.current;
    if (stageId === undefined || !root) return;
    let frame: number;
    const tick = () => {
      // Commit geometry for the same frame as the browser's card animation.
      flushSync(() => measureTopology(root));
      const moving = [...root.querySelectorAll<HTMLElement>('[data-topology-anchor], [data-topology-obstacle], [data-scene-exit]')]
        .some((element) => element.getAnimations().some((animation) => animation.playState === 'running'));
      if (moving) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [stageId]);

  useLayoutEffect(() => {
    if (stageId === undefined) return;
    autoFrame.current = stageAnchor;
    frameTogether.current = stageFrameTogether;
    if (autoFit.current) fitCamera(framedStage.current !== undefined && framedStage.current !== stageId);
    framedStage.current = stageId;
  }, [stageId, stageAnchor, stageFrameTogether]);

  useLayoutEffect(() => {
    if (autoFit.current && world.height && world.width) fitCamera();
  }, [world.height, world.width]);

  return (
    <div className="min-w-0 rounded-lg border border-lynq-border bg-lynq-surface">
      <div className="flex flex-wrap items-center justify-between gap-1 border-b border-lynq-border px-2 py-1.5">
        <div className="flex items-center gap-1">
          <button type="button" aria-label={ui('Zoom out')} title={`${ui('Zoom out')} (−)`} className={control} onClick={() => zoomAtCenter(1 / 1.2)}><Minus size={14} aria-hidden /></button>
          <output aria-label={ui('Canvas zoom')} className="w-9 text-center font-mono text-[10px] text-lynq-muted">{Math.round(camera.scale * 100)}%</output>
          <button type="button" aria-label={ui('Zoom in')} title={`${ui('Zoom in')} (+)`} className={control} onClick={() => zoomAtCenter(1.2)}><Plus size={14} aria-hidden /></button>
          <button type="button" aria-label={ui('Fit to view')} title={`${ui('Fit to view')} (0)`} className={control} onClick={fitAll}><Maximize2 size={13} aria-hidden /><span>{ui('Fit')}</span></button>
        </div>
        {(selectedAnchor || compact) && <button type="button" className={`${control} ${!selectedAnchor ? 'invisible' : ''}`} onClick={locateSelection} title={compact ? ui('Locate selection') : undefined}>
          <Focus size={13} aria-hidden /><span className={compact ? 'sr-only' : undefined}>{ui('Locate selection')}</span>
        </button>}
        <button type="button" aria-pressed={panMode} className={`${control} ${panMode ? 'border-lynq-primary bg-lynq-accent text-lynq-primary' : 'text-lynq-muted'}`}
          aria-label={ui('Pan mode')} title={ui('Enable touch drag and pinch')} onClick={() => setPanMode((active) => !active)}>
          <Hand size={13} aria-hidden /><span>{ui('Pan')}</span>
        </button>
      </div>
      {summary && <p className="border-b border-lynq-border px-2.5 py-1.5 text-xs text-lynq-muted">{summary}</p>}
      <p id={instructions} className="sr-only">
        {ui('Drag the background with a mouse. Turn on Pan mode to drag or pinch with touch.')}{' '}
        {ui('Move the canvas with arrow keys. Use + or − to zoom and 0 to fit. Hold Alt while scrolling to zoom.')}
      </p>
      <div ref={viewport} tabIndex={0} role="region" aria-label={ui('Topology canvas')} aria-describedby={instructions}
        className={`relative isolate overflow-clip outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-lynq-primary ${dragging ? 'cursor-grabbing select-none' : 'cursor-grab'}`}
        style={{ ...(natural ? { paddingBottom: 24 } : { height }), touchAction: panMode ? 'none' : 'pan-y pinch-zoom', backgroundImage: 'radial-gradient(var(--lynq-border) 0.65px, transparent 0.65px)', backgroundSize: '15px 15px' }}
        onKeyDown={onKey} onPointerDown={beginPointer} onPointerMove={movePointer} onPointerUp={endPointer} onPointerCancel={endPointer}
        onPointerLeave={(event) => { if (!event.currentTarget.hasPointerCapture(event.pointerId)) endPointer(event); }}
        onClickCapture={(event) => {
          if (event.detail && performance.now() < suppressClick.current) {
            suppressClick.current = 0;
            event.preventDefault();
            event.stopPropagation();
          }
        }}
        onFocusCapture={(event) => {
          if (event.target === locateFocus.current) return;
          if (event.target === event.currentTarget || !(event.target as HTMLElement).matches(':focus-visible')) return;
          const screen = event.currentTarget.getBoundingClientRect();
          const tile = (event.target as HTMLElement).getBoundingClientRect();
          if (!tile.width || !tile.height) return;
          const dx = tile.left < screen.left + 6 ? screen.left + 6 - tile.left : tile.right > screen.right - 6 ? screen.right - 6 - tile.right : 0;
          const dy = tile.top < screen.top + 6 ? screen.top + 6 - tile.top : tile.bottom > screen.bottom - 6 ? screen.bottom - 6 - tile.bottom : 0;
          if (dx || dy) {
            const current = displayedCamera();
            autoFit.current = false;
            move({ ...current, x: current.x + dx, y: current.y + dy });
          }
        }}>
        <div ref={canvas} data-topology-world="" data-scale={camera.scale}
          className={`${natural ? 'relative w-[calc(100%-24px)] min-w-[310px]' : 'absolute top-0 left-0 w-full'} isolate origin-top-left [&_button]:cursor-pointer [&_summary]:cursor-pointer`}
          style={{ transform: transform(scene ? startCamera : camera) }}>
          {children}
      <svg aria-hidden="true" className="pointer-events-none absolute inset-0 z-[2] size-full overflow-hidden">
        <defs>
          {Object.entries(color).map(([kind, ink]) => <marker key={kind} id={`${markerId}-${kind}`} markerWidth="7" markerHeight="6" markerUnits="userSpaceOnUse"
            refX="7" refY="3" orient="auto"><path d="M0 0 L7 3 L0 6" fill={ink} /></marker>)}
          <marker id={`${markerId}-logical-child`} markerWidth="6" markerHeight="6" markerUnits="userSpaceOnUse" refX="6" refY="3" orient="auto">
            <path d="M0 0 L6 3 L0 6" fill={color.render} />
          </marker>
          <marker id={`${markerId}-blocked`} markerWidth="6" markerHeight="6" markerUnits="userSpaceOnUse" refX="6" refY="3" orient="auto">
            <path d="M0 0 L6 3 L0 6" fill="var(--lynq-status-failed)" />
          </marker>
        </defs>
        {measured.map((edge) => {
          const id = topologyEdgeId(edge);
          const related = !focus.size || focus.has(edge.from) && focus.has(edge.to);
          return (
            <g key={id} className={scene ? 'topology-scene-edge' : undefined} data-topology-edge={edge.kind} data-edge-from={edge.from} data-edge-to={edge.to} data-dependency-blocked={edge.blocked || undefined} data-related={related} data-source-side={edge.sourceSide} data-target-side={edge.targetSide}>
              <path d={edge.path} fill="none" stroke={edge.blocked ? 'var(--lynq-status-failed)' : color[edge.kind]} strokeWidth={related ? 1.55 : 1.2}
                opacity={related ? .85 : scene?.contextEdgeOpacity ?? .34} strokeDasharray={edge.blocked || edge.kind === 'route' ? '3 3' : undefined} markerEnd={`url(#${markerId}-${edge.blocked ? 'blocked' : edge.from.startsWith('lynqnode:') ? 'logical-child' : edge.kind})`} />
              {edge.revision !== undefined && <path key={edge.revision} d={edge.path} pathLength={1} fill="none" stroke={color[edge.kind]}
                strokeWidth={2.8} strokeLinecap="round" className="topology-signal" />}
              {edge.request !== undefined && <path key={edge.request} data-http-signal={edge.request} d={edge.path} pathLength={1} fill="none"
                stroke={color.route} strokeWidth={4} strokeLinecap="round" className="topology-signal" />}
            </g>
          );
        })}
      </svg>
        </div>
      </div>
      <style>{`
        .topology-signal { opacity: 0; }
        @media (prefers-reduced-motion: no-preference) {
          .topology-scene-edge { animation: topology-connect 240ms ease-out; }
          @keyframes topology-connect { from { opacity: 0; } to { opacity: 1; } }
          .topology-signal { stroke-dasharray: .14 1; animation: topology-travel 680ms ease-out both; }
          @keyframes topology-travel {
            from { stroke-dashoffset: .15; opacity: .92; }
            75% { opacity: .85; }
            to { stroke-dashoffset: -1; opacity: 0; }
          }
        }
      `}</style>
    </div>
  );
}
